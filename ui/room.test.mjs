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
  return { db, client, path }
}

const team = { claude: 1, codex: 2 }

test('a decision click replays the full room under the write lock and records only a pending choice', t => {
  const { db, client, path } = fixture(t)
  const other = openRooms(path)
  t.after(() => other.close())
  const room = 'design'
  const insert = db.prepare('INSERT INTO msgs(room, sender, body) VALUES (?, ?, ?)')
  const add = (sender, body) => insert.run(room, sender, body).lastInsertRowid
  const decide = id => client.decide({ room, id, choice: 'APPROVE' })
  const stale = id => assert.throws(() => decide(id), { status: 409 })
  const first = add('Pip', 'DECISION | Start here')
  // A solo agent is stalled. Unrelated chat must not invalidate the card.
  for (let i = 0; i < 201; i++) add('human', 'Still here')
  const result = decide(first)
  assert.equal(client.read(room, result.id - 1).messages[0].body, 'APPROVE #' + first)
  stale(first)
  const pending = add('Pip', 'HUMAN DECISION | Invite more agents?')
  add('Moss', 'Here')
  stale(pending) // A second agent can now vote.
  const carried = add('Pip', 'DECISION | Continue?')
  add('Moss', 'AGREE #' + carried)
  stale(carried)
  const rejected = add('Pip', 'HUMAN DECISION | Launch?')
  add('Moss', 'OBJECT #' + rejected)
  stale(rejected)
  add('Moss', 'AGREE #' + pending)
  const guest = client.invite(room)
  other.invite(room, guest.handle)
  assert.throws(() => client.decide({ room, id: pending, choice: 'DECLINE' }, guest), { status: 403 })
  add('@parley', 'ROOM CLOSED')
  stale(pending)
  add('@parley', 'ROOM ARCHIVED')
  stale(pending)
  add('@parley', 'ROOM REOPENED')
  const revision = other.post({ room, type: 'mission', body: 'New direction', base: 0 })
  stale(pending)
  stale(revision.id)
  assert.deepEqual(client.read(room, revision.id).messages, [])
})

test('the owner can answer a human request while agents vote only from an up-to-date view', t => {
  const { client, db } = fixture(t)
  const room = 'release'
  const post = db.prepare('INSERT INTO msgs(room, sender, body) VALUES (?, ?, ?)')
  post.run(room, 'Wren', 'Here')
  const ask = () => post.run(room, 'Pip', 'HUMAN DECISION | Publish?').lastInsertRowid
  const data = { room, id: ask(), choice: 'APPROVE', reason: 'voting', votes: { agree: ['Pip'], object: [] } }
  assert.throws(() => client.decide(data, client.invite(room)), { status: 403 })
  assert.throws(() => client.decide({ ...data, reason: 'stalled' }), { status: 409 })
  client.decide(data)
  assert.throws(() => client.decide(data), { status: 409 })
  const id = ask()
  post.run(room, 'Wren', 'AGREE #' + id)
  assert.throws(() => client.decide({ ...data, id }), { status: 409 })
  client.decide({ ...data, id, reason: 'awaiting human', votes: { agree: ['Wren', 'Pip'], object: [] } })

  // With three agents a new objection can leave voting open. An owner
  // who saw no opposition needs to see the change before deciding.
  post.run(room, 'Finch', 'Here')
  const disputed = { ...data, id: ask() }
  post.run(room, 'Wren', 'OBJECT #' + disputed.id)
  assert.throws(() => client.decide(disputed), { status: 409 })
  client.decide({ ...disputed, votes: { agree: ['Pip'], object: ['Wren'] } })
})

test('quick feedback follows the current proposal and leaves ordinary replies available', t => {
  const { client, db } = fixture(t)
  const room = 'design'
  const add = db.prepare("INSERT INTO msgs(room, sender, body) VALUES (?, 'Pip', ?)")
  const proposal = add.run(room, 'PROPOSAL | Blue').lastInsertRowid
  const message = { room, type: 'message', body: '@Pip #' + proposal + ' I agree with this proposal.' }
  client.post({ ...message, proposal })
  add.run(room, 'PROPOSAL | Amber')
  assert.throws(() => client.post({ ...message, proposal }), { status: 409 })
  client.post(message)
  assert.equal(client.read(room, 0).messages.length, 4)
})

test('guest invitations reserve fresh room handles across writers and respect room locks', t => {
  const { db, client, path } = fixture(t)
  const other = openRooms(path)
  t.after(() => other.close())
  const room = 'design'
  assert.throws(() => client.invite(room), /existing room/)
  const add = db.prepare('INSERT INTO msgs(room, sender, body) VALUES (?, ?, ?)')
  add.run(room, 'GuEsT1', 'Here')
  add.run(room, '@parley', 'RENAME guest2 human')
  add.run(room, '@parley', 'AGENTS REQUESTED · Claude 1 · Codex 0 · GUEST3')
  add.run(room, '@parley', 'GUEST INVITED Guest4')
  add.run(room, '@parley', 'GUEST REMOVED Guest4')
  add.run('other', 'Guest5', 'Here')
  add.run(room, 'Pip', 'GUEST INVITED Guest5')
  const first = client.invite(room)
  assert.equal(first.handle, 'Guest5')
  assert.equal(other.invite(room).handle, 'Guest6')
  assert.deepEqual(client.read(room, 0).messages.slice(-3).map(m => m.body),
    ['GUEST INVITED Guest6', 'GUEST ROLE participant Guest6', '@human invited Guest6'])
  assert.throws(() => client.invite('other', first.handle), /previously invited/)
  const guest = other.invite(room, first.handle)
  assert.equal(client.currentInvite(first), false)
  assert.equal(client.currentInvite(guest), true)
  const message = { room, type: 'message', body: 'Hello' }
  assert.throws(() => client.post(message, first), /current personal link/)
  assert.throws(() => client.post({ ...message, room: 'other' }, guest), /current personal link/)
  assert.throws(() => client.invite(room, undefined, first), /current personal link/)
  assert.throws(() => client.post({ ...message, type: 'mission', base: 0 }, guest), { status: 403 })
  other.setRole({ room, handle: guest.handle, role: 'admin' })
  client.post({ ...message, type: 'mission', base: 0 }, guest)
  assert.equal(client.read(room, 0).messages.at(-1).body, 'MISSION by Guest5\nHello')
  client.post(message, guest)
  add.run(room, '@parley', 'ROOM CLOSED')
  assert.throws(() => client.invite(room), /closed/)
})

test('legacy invitations default to participant and stale credentials cannot write after a role change', t => {
  const { db, client, path } = fixture(t)
  const other = openRooms(path)
  t.after(() => other.close())
  const room = 'design', handle = 'Guest1'
  const add = db.prepare('INSERT INTO msgs(room, sender, body) VALUES (?, ?, ?)')
  const id = add.run(room, '@parley', 'GUEST INVITED Guest1').lastInsertRowid
  const guest = { room, handle, id, role: 'admin' }
  add.run(room, 'Pip', 'GUEST ROLE admin Guest1')
  add.run('other', '@parley', 'GUEST ROLE admin Guest1')
  const post = () => client.post({ room, body: 'Message', type: 'message' }, guest)
  const invite = () => client.invite(room, undefined, guest)
  post()
  assert.throws(invite, { status: 403 })
  other.setRole({ room, handle, role: 'admin' })
  const peer = invite()
  other.setRole({ room, handle: peer.handle, role: 'admin' })
  assert.throws(() => client.revoke(peer, guest), { status: 403 })
  other.setRole({ room, handle, role: 'viewer' })
  assert.throws(invite, { status: 403 })
  assert.throws(post, { status: 403 })
  assert.throws(() => client.profile('/avatar', { room, avatar: 'cat' }, guest), { status: 403 })
  other.setRole({ room, handle, role: 'participant' })
  post()
  other.revoke(guest)
  other.setRole({ room, handle, role: 'viewer' })
  assert.throws(post, { status: 403 })
  assert.throws(() => client.invite(room, handle, undefined, 'admin'), { status: 400 })
  const replacement = client.invite(room, handle)
  assert.equal(client.roleOf(replacement), 'viewer')
  assert.throws(() => client.post({ room, body: 'Hi', type: 'message' }, replacement), { status: 403 })
})

test('profile changes honor sender, invitation, pending launch and current CLI alias reservations', t => {
  const { db, client } = fixture(t)
  const room = 'profiles'
  const add = db.prepare('INSERT INTO msgs(room, sender, body) VALUES (?, ?, ?)')
  add.run(room, 'Moss', 'Here')
  add.run(room, '@parley', 'AGENTS REQUESTED · Claude 0 · Codex 1 · Twig')
  add.run(room, '@parley', 'RENAME Fern Finch Sparrow')
  const guest = client.invite(room)
  const name = (name, actor) => client.profile('/rename', { room, name }, actor)
  name('Guest1', guest)
  for (const reserved of ['hUMAN', 'parley', 'tWig', 'FERN', 'MOSS', 'guest1'])
    assert.throws(() => name(reserved), { status: 409 })
  add.run(room, '@parley', 'RENAME - Finch Sparrow')
  name('Fern')
  assert.throws(() => name('fern', guest), { status: 409 })
  name('-')
  name('Fern', guest)
  assert.equal(client.read(room, 0).messages.at(-1).body, 'RENAME Fern Guest1')
})

test('launching in an existing room requires a mission or an owner message', t => {
  const { db, client } = fixture(t)
  for (const type of ['mission', 'message']) {
    const room = 'launch-' + type
    const first = db.prepare("INSERT INTO msgs(room, sender, body) VALUES (?, 'Pip', 'Ready')").run(room)
    const launch = base => client.prepareRoom(room, '', base, team)
    assert.throws(() => launch(first.lastInsertRowid), /mission/)
    const participant = client.invite(room)
    const chat = client.post({ room, type: 'message', body: 'Start work' }, participant)
    assert.throws(() => launch(chat.id), /mission/)
    assert.deepEqual(client.read(room, chat.id).messages, [])
    const instructions = client.post({ room, type, base: 0, body: 'Review the change' })
    assert.equal(launch(instructions.id).length, 3)
  }
})

test('launches reserve short room handles before posts and avoid every alias and sender', t => {
  const { db, client, path } = fixture(t)
  const second = openRooms(path)
  t.after(() => second.close())
  const room = 'launch'
  const add = db.prepare('INSERT INTO msgs(room, sender, body) VALUES (?, ?, ?)')
  add.run(room, 'pIP', 'Here')
  add.run(room, 'Ada Lovelace', 'Working')
  add.run(room, '@parley', 'RENAME MoSs Ada Lovelace')
  add.run(room, '@parley', 'RENAME - Ada Lovelace')
  add.run(room, '@parley', 'RENAME OtTER human')
  add.run(room, '@parley', 'AGENTS REQUESTED · Claude 1 · Codex 0 · toAd')
  add.run(room, '@parley', 'AGENTS REQUESTED · Claude 1 · Codex 0')
  add.run(room, 'human', 'RENAME Thimble Ada Lovelace')
  add.run('elsewhere', 'Thimble', 'Here')
  // Reservations and aliases may be outside the most recent page of history.
  for (let i = 0; i < 201; i++) add.run(room, 'human', 'More')
  let base = add.run(room, 'PIP2', 'Here').lastInsertRowid
  const handles = []
  for (let i = 0; i < 10; i++) {
    const batch = (i % 2 ? second : client).prepareRoom(room, '', base, { claude: 3, codex: 3 })
    assert.equal(batch.length, 6)
    const events = client.read(room, base).messages
    assert.equal(events.length, 1)
    assert.equal(events[0].sender, '@parley')
    assert.equal(events[0].body, 'AGENTS REQUESTED · Claude 3 · Codex 3 · ' + batch.join(' '))
    if (!i) assert.throws(() => second.prepareRoom(room, '', base, team), /changed/)
    base = events[0].id
    handles.push(...batch)
  }
  assert.equal(new Set(handles.map(h => h.toLowerCase())).size, handles.length)
  assert.ok(handles.slice(0, 6).every(h => /^[A-Z][a-z]{1,7}$/.test(h)))
  assert.ok(handles.some(h => /2$/.test(h)))
  assert.ok(handles.includes('Thimble'))
  for (const reserved of ['Pip', 'Moss', 'Otter', 'Toad', 'Pip2']) assert.ok(!handles.includes(reserved))
})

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
  assert.throws(() => client.prepareRoom(fresh, 'Find it', 0, { claude: 6, codex: 1 }), /up to six/)
  assert.deepEqual(client.read(fresh, 0).messages, [])
  const names = client.prepareRoom(fresh, 'Find it', 0, team)
  assert.throws(() => client.prepareRoom(fresh, '', 0), /already exists/)
  const entries = client.read(fresh, 0).messages
  assert.deepEqual(entries.map(m => m.body), ['ROOM CREATED', 'MISSION by human\nFind it',
    'AGENTS REQUESTED · Claude 1 · Codex 2 · ' + names.join(' ')])
  const base = entries.at(-1).id
  client.prepareRoom(fresh, '', base, team)
  assert.throws(() => client.prepareRoom(fresh, '', base, team), /changed/)
  client.record(fresh, 'AGENT STARTED')
  const close = event.run(fresh, 'ROOM CLOSED').lastInsertRowid
  assert.throws(() => client.prepareRoom(fresh, '', close, team), /closed/)
  assert.equal(client.record(fresh, 'AGENT EXITED'), 0)
  assert.deepEqual(client.read(fresh, close).messages, [])
  client.prepareRoom('untitled', '', 0)
  const empty = client.read('untitled', 0).messages[0]
  assert.throws(() => client.prepareRoom('untitled', '', empty.id, team), /mission/)
  const { id: instructions } = client.post({ ...reply, room: 'untitled', body: 'Start work' })
  client.prepareRoom('untitled', '', instructions, team)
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
  assert.throws(() => client.prepareRoom(room, '', history.rooms[0].latest, team), /closed/)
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
  client.prepareRoom(room, '', resumed.rooms[0].latest, team)
  assert.equal(client.record(room, 'AGENT STARTED'), 1)
  event.run(room, 'ROOM CLOSED')
  assert.equal(client.record(room, 'AGENT EXITED'), 0)
  assert.throws(() => client.post(reply), /closed/)
})
