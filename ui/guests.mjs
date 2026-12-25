import { createHash, randomBytes } from 'node:crypto'
import { InputError, validateRoom } from './room.mjs'

const key = authorization => createHash('sha256').update(authorization).digest('hex')

// Credentials last for this server run. Only the handle goes in the log.
export function guestAccess(db) {
  const active = new Map()
  // Another UI on the same database can replace a link. Only the latest
  // invitation for that handle is valid, irrespective of which UI issued it.
  function lookup(id) {
    const guest = active.get(id)
    if (guest && db.currentInvite(guest)) return guest
    active.delete(id)
  }
  function handles(room) {
    const names = []
    for (const [id, guest] of active)
      if (guest.room === room && lookup(id)) names.push(guest.handle)
    return names
  }
  return {
    handles,
    invite({ room, handle, role }, origin, issuer) {
      if (issuer && handle !== undefined) throw new InputError('Only the owner can restore access.', 403)
      if (handle !== undefined && handles(room).includes(handle))
        throw new InputError('That person already has an active link. Revoke it first.', 409)
      const token = randomBytes(32).toString('hex')
      const guest = db.invite(room, handle, issuer, role)
      active.set(key('Bearer ' + token), guest)
      return { handle: guest.handle, link: origin + '/#' + token }
    },
    revoke({ room, handle }, issuer) {
      validateRoom(room)
      // Personal links with no management rights must not learn which
      // handles have a live link from the response to a revoke request.
      if (issuer && db.roleOf(issuer) !== 'admin')
        throw new InputError('Your role does not allow this action.', 403)
      for (const [id, guest] of active) {
        if (guest.room !== room || guest.handle !== handle || !lookup(id)) continue
        db.revoke(guest, issuer)
        active.delete(id)
        return {}
      }
      throw new InputError('No active link for that person in this room.', 404)
    },
    authenticate(authorization) {
      const guest = authorization && lookup(key(authorization))
      if (!guest) throw new InputError('Open a current personal link or the private owner link.', 403)
      return guest
    }
  }
}
