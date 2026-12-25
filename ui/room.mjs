import { randomInt } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { digest } from './decisions.mjs'

export class InputError extends Error {
  constructor(message, status = 400) {
    super(message)
    this.status = status
  }
}

export function validateRoom(room) {
  if (typeof room !== 'string' || !room || /[\r\n\0]/.test(room))
    throw new InputError('Choose a non-empty, single-line room name.')
  return room
}

// Only the most recent reserved room event determines whether writes are allowed.
const roomEvent = room => `coalesce((SELECT body FROM msgs
  WHERE room = ${room} AND sender = '@parley'
    AND body IN ('ROOM CLOSED', 'ROOM ARCHIVED', 'ROOM REOPENED')
  ORDER BY id DESC LIMIT 1), '')`
const locked = "('ROOM CLOSED', 'ROOM ARCHIVED')"
const mission = "sender = '@parley' AND substr(body, 1, 11) = 'MISSION by '"

const handlePool = [
  'Pip', 'Moss', 'Toad', 'Thimble', 'Lark', 'Twig', 'Noodle', 'Fig',
  'Sprout', 'Waffle', 'Puck', 'Mochi', 'Wisp', 'Bean', 'Juniper', 'Doodle',
  'Poppy', 'Ziggy', 'Clover', 'Cricket', 'Acorn', 'Wren', 'Otter', 'Pebble'
]

function takenHandles(history) {
  const taken = new Set()
  for (const { sender, event } of history) {
    taken.add(sender.toLowerCase())
    if (!event) continue
    const rename = /^RENAME (\S+) /.exec(event)
    if (rename) taken.add(rename[1].toLowerCase())
    const guest = /^GUEST INVITED (\S+)$/.exec(event)
    if (guest) taken.add(guest[1].toLowerCase())
    const launch = /^AGENTS REQUESTED · Claude \d+ · Codex \d+ · (.+)$/.exec(event)
    if (launch) for (const name of launch[1].split(' ')) taken.add(name.toLowerCase())
  }

  return taken
}

function pickHandles(history, count) {
  const taken = takenHandles(history)
  const handles = []
  for (let round = 1; handles.length < count; round++) {
    const available = handlePool.map(name => round === 1 ? name : name + round)
      .filter(name => !taken.has(name.toLowerCase()))
    while (available.length && handles.length < count)
      handles.push(available.splice(randomInt(available.length), 1)[0])
  }
  return handles
}

function defaultRoom(rooms) {
  const pick = rooms.find(r => !r.closed) ?? rooms.find(r => !r.archived)
  if (pick) return pick.room
  // Even 'general' could be in the archive. Start with an unused name.
  const names = new Set(rooms.map(r => r.room))
  let name = 'general'
  for (let i = 2; names.has(name); i++) name = 'general-' + i
  return name
}

export function openRooms(path) {
  const db = new DatabaseSync(path)
  db.exec('PRAGMA busy_timeout = 3000')
  const latest = db.prepare('SELECT coalesce(max(id), 0) AS id FROM msgs WHERE room = ?')
  const list = db.prepare(`WITH rooms AS (
    SELECT room, max(id) AS latest, ${roomEvent('m.room')} AS event
    FROM msgs m GROUP BY room
  ) SELECT room, latest, event IN ${locked} AS closed, event = 'ROOM ARCHIVED' AS archived
    FROM rooms ORDER BY latest DESC`)
  const messages = db.prepare(`SELECT id, sender, body, ts FROM msgs
    WHERE room = ? AND id > ? ORDER BY id LIMIT ?`)
  const version = db.prepare(`SELECT coalesce(max(id), 0) AS id FROM msgs
    WHERE room = ? AND ${mission}`)
  const history = db.prepare(`SELECT sender, CASE WHEN sender = '@parley' THEN body END AS event
    FROM msgs WHERE room = ?`)
  const append = db.prepare(`INSERT INTO msgs (room, sender, body)
    SELECT ?, ?, ? WHERE ${roomEvent('?')} NOT IN ${locked}`)
  const invitation = db.prepare(`SELECT id FROM msgs WHERE room = ? AND sender = '@parley'
    AND body = 'GUEST INVITED ' || ? ORDER BY id DESC LIMIT 1`)
  const lastAccess = db.prepare(`SELECT id, body FROM msgs WHERE room = ? AND sender = '@parley'
    AND body IN ('GUEST INVITED ' || ?, 'GUEST REMOVED ' || ?) ORDER BY id DESC LIMIT 1`)
  function currentInvite({ room, handle, id }) {
    const last = lastAccess.get(room, handle, handle)
    return last?.id === id && last?.body === 'GUEST INVITED ' + handle
  }
  const roomState = db.prepare(`SELECT ${roomEvent('?')} AS event`)
  const event = db.prepare("INSERT INTO msgs (room, sender, body) VALUES (?, '@parley', ?)")
  const instructions = db.prepare(`SELECT 1 FROM msgs WHERE room = ? AND (
    sender = 'human' OR sender IN (SELECT substr(body, 15) FROM msgs
      WHERE room = ? AND sender = '@parley' AND body GLOB 'GUEST INVITED *')
    ) LIMIT 1`)

  // Check the credential again under the same lock as the write. Another
  // server could have issued a replacement while the request was in flight.
  function write(room, guest, action) {
    validateRoom(room)
    db.exec('BEGIN IMMEDIATE')
    try {
      if (guest && (guest.room !== room || !currentInvite(guest)))
        throw new InputError('Open a current personal link for this room.', 403)
      const result = action(guest?.handle ?? 'human')
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  return {
    currentInvite,
    // Reserve the handle before releasing the write lock. A revoked link
    // still owns its original history, including any replies addressed to it.
    invite(room, handle, guest) {
      return write(room, guest, actor => {
        if (!latest.get(room).id) throw new InputError('Invite someone to an existing room.', 409)
        const verb = handle === undefined ? 'invited' : 'reissued'
        if (handle === undefined) {
          const taken = takenHandles(history.iterate(room))
          let n = 1
          while (taken.has('guest' + n)) n++
          handle = 'Guest' + n
        } else if (handle === actor || typeof handle !== 'string' || !/^Guest[1-9]\d*$/.test(handle) || !invitation.get(room, handle)) {
          throw new InputError('Choose a previously invited guest from this room.', 409)
        }
        const result = append.run(room, '@parley', 'GUEST INVITED ' + handle, room)
        if (!result.changes) throw new InputError('This room is closed.', 409)
        event.run(room, `@${actor} ${verb} ${handle}`)
        return { room, handle, id: result.lastInsertRowid }
      })
    },
    revoke(target, guest) {
      const { room, handle } = target
      return write(room, guest, actor => {
        if (!currentInvite(target)) throw new InputError('That link is no longer active.', 409)
        // A closed room stays read-only. The server still drops the token.
        if (append.run(room, '@parley', 'GUEST REMOVED ' + handle, room).changes)
          event.run(room, `@${actor} revoked ${handle}`)
      })
    },
    transition(action, { room, base }, guest) {
      return write(room, guest, actor => {
        const state = roomState.get(room).event
        if (!base || latest.get(room).id !== base)
          throw new InputError('The room changed. Review the latest messages and try again.', 409)
        let verb
        if (action === 'close' && (!state || state === 'ROOM REOPENED')) verb = 'closed'
        else if (action === 'archive' && state === 'ROOM CLOSED') verb = 'archived'
        else if (action === 'reopen' && (state === 'ROOM CLOSED' || state === 'ROOM ARCHIVED')) verb = 'reopened'
        else throw new InputError('That action is unavailable in the current room state.', 409)
        event.run(room, `@${actor} ${verb} the room`)
        return { id: event.run(room, 'ROOM ' + verb.toUpperCase()).lastInsertRowid }
      })
    },
    // Reserve a new name or a precise room snapshot before launching.
    // A repeated request can never start the same batch twice.
    prepareRoom(room, goal, base, request, guest) {
      return write(room, guest, actor => {
        const current = latest.get(room).id
        if (base === 0) {
          if (current) throw new InputError('That room already exists. Open it from the room list.', 409)
          append.run(room, '@parley', 'ROOM CREATED', room)
          if (goal) append.run(room, '@parley', 'MISSION by human\n' + goal, room)
        } else if (!current || current !== base || !request) {
          throw new InputError('Room changed. Review the latest messages and reopen the launch form.', 409)
        } else if (!version.get(room).id && !instructions.get(room, room)) {
          throw new InputError('Set a mission or post instructions before starting agents.')
        }
        // Reserve the handles in the same transaction as the snapshot check.
        // The next batch may arrive before any of these agents has posted.
        let handles
        if (request) {
          const { claude, codex } = request
          if (![claude, codex].every(n => Number.isInteger(n) && n >= 0) || claude + codex > 6)
            throw new InputError('Choose up to six agents.')
          handles = pickHandles(history.iterate(room), claude + codex)
          const launch = `AGENTS REQUESTED · Claude ${claude} · Codex ${codex} · ${handles.join(' ')}`
          if (guest) event.run(room, `@${actor} requested agents`)
          if (!append.run(room, '@parley', launch, room).changes)
            throw new InputError('This room is closed.', 409)
        }
        return handles
      })
    },
    record(room, event) {
      return append.run(room, '@parley', event, room).changes
    },
    read(room, after) {
      if (!Number.isSafeInteger(after) || after < 0) throw new InputError('Invalid cursor.')
      const rooms = list.all()
      room = validateRoom(room ?? defaultRoom(rooms))
      return { rooms, room, messages: messages.all(room, after, 200) }
    },
    decide({ room, id, choice }, guest) {
      if (!Number.isSafeInteger(id) || id <= 0 || !['APPROVE', 'DECLINE'].includes(choice))
        throw new InputError('Choose a decision to approve or decline.')
      return write(room, guest, actor => {
        // Replay every page while holding the write lock. A vote, a new
        // mission or another click may have retired the displayed request.
        const report = digest(messages.all(room, 0, -1))
        if (!report.access.includes(actor)) throw new InputError('You cannot decide for this room.', 403)
        if (!report.pending.some(item => item.id === id))
          throw new InputError('This decision is no longer pending. Open Catch up again.', 409)
        const result = append.run(room, actor, choice + ' #' + id, room)
        if (!result.changes) throw new InputError('This room is closed.', 409)
        return { id: result.lastInsertRowid }
      })
    },
    post({ room, type, body, base }, guest) {
      if (typeof body !== 'string' || !body.trim() || body.includes('\0'))
        throw new InputError('Enter a message or mission.')
      if (!['message', 'mission'].includes(type)) throw new InputError('Unknown post type.')

      body = body.replace(/\n+$/, '')

      // Match the CLI event format. Serialize the version check with both
      // CLI and browser writers, even if the room has never been used.
      return write(room, guest, actor => {
        const edit = type === 'mission'
        if (edit && version.get(room).id !== base)
          throw new InputError('The mission changed. Review the new version before saving.', 409)
        const result = append.run(room, edit ? '@parley' : actor,
          edit ? 'MISSION by ' + actor + '\n' + body : body, room)
        if (!result.changes) throw new InputError('This room is closed.', 409)
        return { id: result.lastInsertRowid }
      })
    },
    close() { db.close() }
  }
}
