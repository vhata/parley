import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { readFile, realpath, stat } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { parseArgs, promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { InputError, openRooms, validateRoom } from './room.mjs'

const usage = 'Usage: parley ui [ROOM] [--dir PATH] [--port 0..65535]'
function fail(error) {
  console.error('Parley:', error.message)
  if (error.message !== usage) console.error(usage)
  process.exit(1)
}

async function start() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { dir: { type: 'string' }, port: { type: 'string', default: '0' } }
  })
  const port = Number(values.port)
  if (positionals.length > 1 || !/^\d+$/.test(values.port) || port > 65535)
    throw new Error(usage)
  const initial = positionals.length ? validateRoom(positionals[0]) : null
  const dir = await realpath(values.dir ?? '.')
  if (!(await stat(dir)).isDirectory()) throw new Error('--dir must be a directory')
  const path = process.env.PARLEY_DB
  if (!path || !(await stat(path).catch(() => null))?.isFile())
    throw new Error('Start with parley ui after running ./setup.sh.')
  const db = openRooms(path)
  return { db, dir, port, initial }
}
const { db, dir, port, initial } = await start().catch(fail)
const token = randomBytes(32).toString('hex')
const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/logo.png', ['../assets/logo.png', 'image/png']],
  ['/style.css', ['style.css', 'text/css']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/view.js', ['view.js', 'text/javascript']]
])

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

let origin
const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Content-Security-Policy', "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  try {
    if (req.headers.host !== new URL(origin).host ||
        (req.headers.origin && req.headers.origin !== origin))
      throw new InputError('Forbidden', 403)
    const { pathname, searchParams } = new URL(req.url, origin)
    if (req.method === 'GET' && assets.has(pathname)) {
      const [file, mime] = assets.get(pathname)
      const body = await readFile(new URL(file, import.meta.url))
      res.setHeader('Content-Type', mime)
      return res.end(body)
    }
    if (req.headers.authorization !== 'Bearer ' + token)
      throw new InputError('Open the full link printed by parley ui.', 403)
    let data
    if (req.method === 'GET' && pathname === '/state') {
      data = db.read(searchParams.get('room') ?? initial, Number(searchParams.get('after')))
    } else if (req.method === 'GET' && pathname === '/workspace') {
      data = await inspect()
    } else if (req.method === 'GET' && pathname === '/prompt') {
      const cli = fileURLToPath(new URL('../parley', import.meta.url))
      const room = validateRoom(searchParams.get('room'))
      const args = ['prompt', room]
      if (searchParams.get('workflow') === '1') args.push('--workflow')
      const { stdout } = await promisify(execFile)(cli, args, { timeout: 3000 })
      data = { prompt: stdout }
    } else if (req.method === 'POST' && pathname === '/post') {
      data = db.post(await readPost(req))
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
})

server.on('error', fail)
server.listen(port, '127.0.0.1', () => {
  origin = 'http://127.0.0.1:' + server.address().port
  console.log(`Open ${origin}/#${token}\nKeep this local link private. Press Ctrl+C to stop.`)
})
