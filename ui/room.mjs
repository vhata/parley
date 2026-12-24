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
  const list = db.prepare(`SELECT room, max(id) AS latest, max(${closed}) AS closed
    FROM msgs GROUP BY room ORDER BY latest DESC`)
  const messages = db.prepare(`SELECT id, sender, body, ts FROM msgs
    WHERE room = ? AND id > ? ORDER BY id LIMIT 200`)
  const version = db.prepare(`SELECT coalesce(max(id), 0) AS id FROM msgs
    WHERE room = ? AND ${mission}`)
  const append = db.prepare(`INSERT INTO msgs (room, sender, body)
    SELECT ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM msgs WHERE room = ? AND ${closed})`)

  return {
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
