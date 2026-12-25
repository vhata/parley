import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openRooms } from './room.mjs'

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'parley-'))
  const path = join(dir, 'test.db')
  const db = new DatabaseSync(path)
  db.exec('CREATE TABLE msgs(id INTEGER PRIMARY KEY, room TEXT, sender TEXT, body TEXT, ts DATETIME DEFAULT CURRENT_TIMESTAMP)')
  const client = openRooms(path)
  t.after(() => {
    client.close()
    db.close()
    rmSync(dir, { recursive: true })
  })
  return { db, client }
}

test('human posts and mission revisions share the existing log and respect other writers', t => {
  const { db, client } = fixture(t)
  const room = "it's #14"
  const edit = { room, type: 'mission', body: 'Ship\nwith proof', base: 0 }
  assert.equal(client.read(null, 0).room, 'general')
  assert.throws(() => client.post({ ...edit, room: 'bad\nname' }))
  assert.throws(() => client.post({ ...edit, body: '  ' }))
  assert.throws(() => client.read(room, -1))
  const { id } = client.post(edit)
  const reply = { room, type: 'message', sender: '@parley', body: 'ROOM CLOSED' }
  client.post(reply)
  const snapshot = client.read(null, 0)
  assert.equal(snapshot.room, room)
  assert.equal(snapshot.rooms[0].closed, 0)
  assert.equal(snapshot.messages[0].body, 'MISSION by human\nShip\nwith proof')
  assert.equal(snapshot.messages[1].sender, 'human')
  assert.equal(client.read(room, id).messages.length, 1)
  const event = db.prepare("INSERT INTO msgs(room, sender, body) VALUES (?, '@parley', ?)")
  const revision = event.run(room, 'MISSION by other\nNew').lastInsertRowid
  assert.throws(() => client.post({ ...edit, base: id }), /mission changed/)
  client.post({ ...edit, base: revision })
  event.run(room, 'ROOM CLOSED')
  assert.throws(() => client.post(reply), /closed/)
  assert.throws(() => client.post({ ...edit, base: revision + 1 }), /closed/)
  assert.equal(client.read(room, 0).messages.length, 5)
  client.post({ ...edit, room: 'elsewhere' })
  assert.equal(client.read(null, 0).room, 'elsewhere')
  client.post({ ...reply, room: '  ', body: 'Legacy name\n' })
  assert.equal(client.read(null, 0).room, '  ')
  assert.equal(client.read(null, 0).messages[0].body, 'Legacy name')

  const fresh = 'new room'
  client.prepareRoom(fresh, 'Find it', 0, 'AGENTS REQUESTED')
  assert.throws(() => client.prepareRoom(fresh, '', 0), /already exists/)
  const entries = client.read(fresh, 0).messages
  assert.deepEqual(entries.map(m => m.body), ['ROOM CREATED', 'MISSION by human\nFind it', 'AGENTS REQUESTED'])
  const base = entries.at(-1).id
  client.prepareRoom(fresh, '', base, 'AGENTS REQUESTED')
  assert.throws(() => client.prepareRoom(fresh, '', base, 'AGENTS REQUESTED'), /changed/)
  client.record(fresh, 'AGENT STARTED')
  const close = event.run(fresh, 'ROOM CLOSED').lastInsertRowid
  assert.throws(() => client.prepareRoom(fresh, '', close, 'AGENTS REQUESTED'), /closed/)
  assert.equal(client.record(fresh, 'AGENT EXITED'), 0)
  assert.deepEqual(client.read(fresh, close).messages, [])
  client.prepareRoom('untitled', '', 0)
  const empty = client.read('untitled', 0).messages[0]
  assert.throws(() => client.prepareRoom('untitled', '', empty.id, 'AGENTS REQUESTED'), /mission/)
  const { id: instructions } = client.post({ ...reply, room: 'untitled', body: 'Start work' })
  client.prepareRoom('untitled', '', instructions, 'AGENTS REQUESTED')
})

test('archived rooms keep history, leave the default selection and reopen in place', t => {
  const { db, client } = fixture(t)
  const room = 'general'
  const event = db.prepare("INSERT INTO msgs(room, sender, body) VALUES (?, '@parley', ?)")
  const edit = { room, type: 'mission', body: 'Continue', base: 0 }
  const reply = { room, type: 'message', body: 'ROOM ARCHIVED' }
  client.post(reply)
  event.run('other', 'ROOM CLOSED')
  assert.equal(client.read(null, 0).room, room)
  event.run(room, 'ROOM CLOSED')
  event.run(room, 'ROOM ARCHIVED')
  assert.equal(client.read(null, 0).room, 'other')
  const history = client.read(room, 0)
  assert.equal(history.rooms[0].archived, 1)
  assert.equal(history.rooms[0].closed, 1)
  assert.equal(history.messages.length, 3)
  assert.throws(() => client.prepareRoom(room, '', history.rooms[0].latest, 'AGENTS REQUESTED'), /closed/)
  assert.equal(client.record(room, 'AGENT EXITED'), 0)
  assert.throws(() => client.post(reply), /closed/)
  assert.throws(() => client.post(edit), /closed/)
  event.run('other', 'ROOM ARCHIVED')
  assert.equal(client.read(null, 0).room, 'general-2')
  event.run(room, 'ROOM REOPENED')
  client.post(edit)
  client.post(reply)
  const resumed = client.read(null, history.rooms[0].latest)
  assert.equal(resumed.room, room)
  assert.equal(resumed.rooms[0].archived, 0)
  assert.equal(resumed.rooms[0].closed, 0)
  assert.equal(resumed.messages[0].body, 'ROOM REOPENED')
  client.prepareRoom(room, '', resumed.rooms[0].latest, 'AGENTS REQUESTED')
  assert.equal(client.record(room, 'AGENT STARTED'), 1)
  event.run(room, 'ROOM CLOSED')
  assert.equal(client.record(room, 'AGENT EXITED'), 0)
  assert.throws(() => client.post(reply), /closed/)
})
