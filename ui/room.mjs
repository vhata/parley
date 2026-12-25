import { DatabaseSync } from 'node:sqlite'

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

const closed = "sender = '@parley' AND body = 'ROOM CLOSED'"
const mission = "sender = '@parley' AND substr(body, 1, 11) = 'MISSION by '"

export function openRooms(path) {
  const db = new DatabaseSync(path)
  db.exec('PRAGMA busy_timeout = 3000')
  const latest = db.prepare('SELECT coalesce(max(id), 0) AS id FROM msgs WHERE room = ?')
  const list = db.prepare(`SELECT room, max(id) AS latest, max(${closed}) AS closed
    FROM msgs GROUP BY room ORDER BY latest DESC`)
  const messages = db.prepare(`SELECT id, sender, body, ts FROM msgs
    WHERE room = ? AND id > ? ORDER BY id LIMIT 200`)
  const version = db.prepare(`SELECT coalesce(max(id), 0) AS id FROM msgs
    WHERE room = ? AND ${mission}`)
  const append = db.prepare(`INSERT INTO msgs (room, sender, body)
    SELECT ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM msgs WHERE room = ? AND ${closed})`)

  return {
    // Reserve a new name or a precise room snapshot before launching.
    // A repeated request can never start the same batch twice.
    prepareRoom(room, goal, base, request) {
      validateRoom(room)
      db.exec('BEGIN IMMEDIATE')
      try {
        const current = latest.get(room).id
        if (base === 0) {
          if (current) throw new InputError('That room already exists. Open it from the room list.', 409)
          append.run(room, '@parley', 'ROOM CREATED', room)
          if (goal) append.run(room, '@parley', 'MISSION by human\n' + goal, room)
        } else if (!current || current !== base || !request) {
          throw new InputError('Room changed. Review the latest messages and reopen the launch form.', 409)
        } else if (!version.get(room).id &&
          !db.prepare("SELECT 1 FROM msgs WHERE room = ? AND sender = 'human' LIMIT 1").get(room)) {
          throw new InputError('Set a mission or post instructions before starting agents.')
        }
        if (request && !append.run(room, '@parley', request, room).changes)
          throw new InputError('This room is closed.', 409)
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
    record(room, event) {
      return append.run(room, '@parley', event, room).changes
    },
    read(room, after) {
      if (!Number.isSafeInteger(after) || after < 0) throw new InputError('Invalid cursor.')
      const rooms = list.all()
      room = validateRoom(room ?? rooms.find(r => !r.closed)?.room ?? rooms[0]?.room ?? 'general')
      return { rooms, room, messages: messages.all(room, after) }
    },
    post({ room, type, body, base }) {
      validateRoom(room)
      if (typeof body !== 'string' || !body.trim() || body.includes('\0'))
        throw new InputError('Enter a message or mission.')
      if (!['message', 'mission'].includes(type)) throw new InputError('Unknown post type.')

      body = body.replace(/\n+$/, '')

      // Match the CLI event format. Serialize the version check with both
      // CLI and browser writers, even if the room has never been used.
      db.exec('BEGIN IMMEDIATE')
      try {
        const edit = type === 'mission'
        if (edit && version.get(room).id !== base)
          throw new InputError('The mission changed. Review the new version before saving.', 409)
        const result = append.run(room, edit ? '@parley' : 'human',
          edit ? 'MISSION by human\n' + body : body, room)
        if (!result.changes) throw new InputError('This room is closed.', 409)
        db.exec('COMMIT')
        return { id: result.lastInsertRowid }
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
    close() { db.close() }
  }
}
