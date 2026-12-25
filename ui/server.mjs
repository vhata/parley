import { createServer } from 'node:http'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import { readFile, realpath, stat } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { parseArgs, promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { InputError, openRooms, validateRoom } from './room.mjs'
import { loopbackOrigin } from './loopback.mjs'
import { guestAccess } from './guests.mjs'

const usage = 'Usage: parley ui [ROOM] [--dir PATH] [--port 0..65535] [--guest-port 0..65535] [--allow-agents]'
function fail(error) {
  console.error('Parley:', error.message)
  if (error.message !== usage) console.error(usage)
  process.exit(1)
}

async function start() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { dir: { type: 'string' }, port: { type: 'string', default: '0' },
      'guest-port': { type: 'string' }, 'allow-agents': { type: 'boolean', default: false } }
  })
  const port = Number(values.port)
  const guestPort = values['guest-port']
  if (positionals.length > 1 || [values.port, guestPort].some(p => p !== undefined && (!/^\d+$/.test(p) || Number(p) > 65535)))
    throw new Error(usage)
  const initial = positionals.length ? validateRoom(positionals[0]) : null
  const dir = await realpath(values.dir ?? '.')
  if (!(await stat(dir)).isDirectory()) throw new Error('--dir must be a directory')
  const path = process.env.PARLEY_DB
  if (!path || !(await stat(path).catch(() => null))?.isFile())
    throw new Error('Start with parley ui after running ./setup.sh.')
  const db = openRooms(path)
  process.env.PARLEY_DB = resolve(path)
  return { db, dir, port, guestPort, initial, allowAgents: values['allow-agents'] }
}
const { db, dir, port, guestPort, initial, allowAgents } = await start().catch(fail)
const active = new Map()
const guests = guestAccess(db, active)
let token = randomBytes(32).toString('hex')
const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/logo.png', ['../assets/logo.png', 'image/png']],
  ['/style.css', ['style.css', 'text/css']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/activity.js', ['activity.js', 'text/javascript']],
  ['/timeline.mjs', ['timeline.mjs', 'text/javascript']],
  ['/decisions.mjs', ['decisions.mjs', 'text/javascript']],
  ['/view.js', ['view.js', 'text/javascript']]
])

// Keep a running dashboard consistent with its own server through an
// incomplete checkout update. A new worker must read every asset first.
const bundled = new Map()
if (process.send) {
  for (const [file] of assets.values())
    bundled.set(file, await readFile(new URL(file, import.meta.url)))
}

let scan, scannedAt = 0
async function inspect() {
  if (!scan || Date.now() - scannedAt > 5000) {
    scannedAt = Date.now()
    scan = import('./workspace.mjs').then(mod => mod.workspace(dir))
  }
  return scan
}

async function readPost(req) {
  const chunks = []
  let length = 0
  for await (const chunk of req) {
    length += chunk.length
    if (length > 65536) throw new InputError('Post too long. Split it into smaller messages.', 413)
    chunks.push(chunk)
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString())
    if (data && typeof data === 'object') return data
  } catch {}
  throw new InputError('Invalid post.')
}

const cli = fileURLToPath(new URL('../parley', import.meta.url))
async function invitation(room, workflow) {
  const args = ['prompt', validateRoom(room)]
  if (workflow) args.push('--workflow')
  const { stdout } = await promisify(execFile)(cli, args, { timeout: 3000 })
  return stdout
}

async function startRoom({ room, goal = '', claude = 0, codex = 0, workflow = false, confirmed, base = 0 }) {
  validateRoom(room)
  if (!room.trim() || room.length > 120 || typeof goal !== 'string' || goal.includes('\0') || goal.length > 15000)
    throw new InputError('Use a room name up to 120 characters and a mission up to 15,000 characters.')
  if (![claude, codex, base].every(n => Number.isSafeInteger(n) && n >= 0) ||
      claude + codex > 6 || typeof workflow !== 'boolean' || (base && (goal || !claude && !codex)))
    throw new InputError('Choose up to six agents and a valid room.')
  if (!claude && !codex) {
    db.prepareRoom(room, goal.trim(), 0)
    return { started: 0, failed: 0 }
  }
  if (!allowAgents) throw new InputError('Restart the UI with --allow-agents to launch agents.', 403)
  if (confirmed !== true) throw new InputError('Confirm the potential cost before starting agents.', 403)
  if (!base && !goal.trim()) throw new InputError('Set a mission for your agents.')
  const { launchAgents } = await import('./launcher.mjs')
  const prompt = await invitation(room, workflow)
  const handles = db.prepareRoom(room, goal.trim(), base, { claude, codex })
  return launchAgents({ room, dir, claude, codex, handles, prompt, record: body => db.record(room, body) })
}

async function serve(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Content-Security-Policy', "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  try {
    const origin = loopbackOrigin(req.socket.localPort)
    if (req.headers.host !== new URL(origin).host ||
        (req.headers.origin && req.headers.origin !== origin))
      throw new InputError('Forbidden', 403)
    const { pathname, searchParams } = new URL(req.url, origin)
    if (req.method === 'GET' && assets.has(pathname)) {
      const [file, mime] = assets.get(pathname)
      const body = bundled.get(file) ?? await readFile(new URL(file, import.meta.url))
      res.setHeader('Content-Type', mime)
      return res.end(body)
    }
    const authorization = req.headers.authorization
    const dashboard = origin === hostOrigin && authorization === 'Bearer ' + token
    if (!dashboard && origin !== guestOrigin) throw new InputError('Open a current link for this port.', 403)
    const guest = dashboard ? undefined : guests.authenticate(authorization)
    if (req.method === 'POST' && (guest || pathname !== '/post') && req.headers.origin !== origin)
      throw new InputError('Open the local UI to make changes.', 403)
    // The credential selects both the actor and the room. Every route
    // below shares this check, including launches and room management.
    const body = req.method === 'POST' ? await readPost(req) : undefined
    if (body && guest) guests.authenticate(authorization)
    const room = searchParams.get('room') ?? guest?.room
    if (guest && (room !== guest.room || (body && body.room !== guest.room)))
      throw new InputError('Open a personal link for that room.', 403)
    // Default to owner-only for new endpoints. The database checks the
    // current role and invitation again under the lock for each write.
    if (guest && !['/state', '/post', '/rename', '/avatar', '/invite', '/revoke',
      '/close', '/archive', '/reopen'].includes(pathname))
      throw new InputError('Only the owner can do that.', 403)
    let data
    if (req.method === 'GET' && pathname === '/state') {
      data = db.read(room ?? initial, Number(searchParams.get('after')))
      if (guest) data.rooms = data.rooms.filter(item => item.room === guest.room)
      const role = guest ? db.roleOf(guest) : 'owner'
      data.viewer = { handle: guest?.handle ?? 'human', role, scoped: Boolean(guest) }
      if (role === 'owner' || role === 'admin') data.guests = guests.handles(data.room)
      if (!guest && allowAgents) data.launchDir = dir
    } else if (req.method === 'GET' && pathname === '/workspace') {
      data = await inspect()
    } else if (req.method === 'GET' && pathname === '/prompt') {
      data = { prompt: await invitation(room, searchParams.get('workflow') === '1') }
    } else if (req.method === 'POST' && pathname === '/create') {
      data = await startRoom(body)
    } else if (req.method === 'POST' && pathname === '/role') {
      data = db.setRole(body, guest)
    } else if (req.method === 'POST' && pathname === '/invite') {
      data = guests.invite(body, guestOrigin, guest)
    } else if (req.method === 'POST' && pathname === '/revoke') {
      data = guests.revoke(body, guest)
    } else if (req.method === 'POST' && ['/close', '/archive', '/reopen'].includes(pathname)) {
      data = db.transition(pathname.slice(1), body, guest)
    } else if (req.method === 'POST' && (pathname === '/rename' || pathname === '/avatar')) {
      data = db.profile(pathname, body, guest)
    } else if (req.method === 'POST' && pathname === '/decide') {
      data = db.decide(body, guest)
    } else if (req.method === 'POST' && pathname === '/post') {
      data = db.post(body, guest)
    } else {
      throw new InputError('Not found', 404)
    }
    res.end(JSON.stringify(data))
  } catch (error) {
    const known = error instanceof InputError
    res.statusCode = known ? error.status : 500
    if (!known) console.error(error.message)
    res.end(JSON.stringify({ error: known ? error.message : 'Parley could not complete this request.' }))
  }
}

async function listen(port) {
  const server = createServer(serve)
  server.on('error', fail)
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  return server
}

let hostOrigin, guestOrigin
if (process.send) {
  // The daemon owns both listening sockets. Only accepted connections
  // and the in-memory session travel over its private child channel.
  let paused = true, busy = 0, draining = false
  function pauseWhenIdle() {
    if (!draining || busy) return
    paused = true
    draining = false
    process.send({ links: [...active] })
  }
  const http = createServer(async (req, res) => {
    req.socket.setTimeout(0)
    // A client must not reuse an idle connection to a retired process.
    res.setHeader('Connection', 'close')
    if (paused) {
      res.writeHead(503, { Connection: 'close' })
      return res.end()
    }
    busy++
    try { await serve(req, res) }
    finally {
      busy--
      pauseWhenIdle()
    }
  })
  process.on('disconnect', () => process.exit(0))
  process.on('message', (message, socket) => {
    if (message === 'connection') {
      if (!socket) return // The client disconnected during transfer.
      // A socket may already be here before its first HTTP bytes arrive.
      // Drain it through response close, including the final write.
      busy++
      socket.once('close', () => {
        busy--
        pauseWhenIdle()
      })
      http.emit('connection', socket)
      socket.setTimeout(2000)
      socket.resume()
    } else if (message === 'pause') {
      // Never miss a revocation or cut short an agent launch.
      draining = true
      pauseWhenIdle()
    } else if (message === 'resume') {
      draining = false
      paused = false
    } else if (message.type === 'session') {
      hostOrigin = loopbackOrigin(message.port)
      guestOrigin = loopbackOrigin(message.guestPort)
      token = message.token
      for (const [key, guest] of message.links) active.set(key, guest)
      paused = false
      process.send('ready')
    }
  })
  // A different file at the same path must never inherit live credentials.
  const identity = async path => {
    const { dev, ino } = await stat(path, { bigint: true })
    return dev + ':' + ino
  }
  process.send({ port, guestPort, dir, initial, allowAgents,
    database: await identity(process.env.PARLEY_DB), workspace: await identity(dir) })
} else {
  const server = await listen(port)
  hostOrigin = loopbackOrigin(server.address().port)
  const guestServer = guestPort === undefined ? server : await listen(Number(guestPort))
  guestOrigin = loopbackOrigin(guestServer.address().port)
  console.log(`Open ${hostOrigin}/#${token}\nKeep this local link private. Press Ctrl+C to stop.`)
}
