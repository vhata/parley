import { createHash, randomBytes } from 'node:crypto'
import { InputError, validateRoom } from './room.mjs'
import { markerOf } from './decisions.mjs'

const key = authorization => createHash('sha256').update(authorization).digest('hex')

// Credentials last for this server run. Only the handle goes in the log.
export function guestAccess(db) {
  const active = new Map()
  return {
    invite({ room }, origin) {
      const token = randomBytes(32).toString('hex')
      const handle = db.invite(room)
      active.set(key('Bearer ' + token), { room, handle })
      return { handle, link: origin + '/#' + token }
    },
    handles(room) {
      return [...active.values()].filter(g => g.room === room).map(g => g.handle)
    },
    revoke({ room, handle }) {
      validateRoom(room)
      for (const [id, guest] of active) {
        if (guest.room !== room || guest.handle !== handle) continue
        // Closed rooms stay read-only, but the link must still stop working.
        db.record(room, 'GUEST REMOVED ' + handle)
        active.delete(id)
        return {}
      }
      throw new InputError('No active link for that person in this room.', 404)
    },
    authenticate(authorization) {
      const guest = authorization && active.get(key(authorization))
      if (!guest) throw new InputError('Open a current personal link or the private host link.', 403)
      return guest
    }
  }
}

// Only these operations are available to a guest, even on a shared port.
export function guestRequest(db, guest, path, params, body, profile) {
  const { room, handle } = guest
  if (!body && path === '/state' && (params.get('room') ?? room) === room) {
    const data = db.read(room, Number(params.get('after')))
    data.rooms = data.rooms.filter(item => item.room === room)
    data.viewer = { handle, role: 'guest' }
    return data
  }
  if (body?.room === room) {
    if (path === '/rename' || path === '/avatar') return profile(path, body, handle)
    if (path === '/post' && body.type === 'message' && typeof body.body === 'string') {
      if (markerOf(body.body)) throw new InputError('Guests cannot vote, propose or approve.', 403)
      return db.post(body, handle)
    }
  }
  throw new InputError('This personal link only allows chat and profile changes in its room.', 403)
}
