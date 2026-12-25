import { fork } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { lstatSync, mkdirSync, realpathSync, unlinkSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'

const usage = 'Usage: parley daemon start [ROOM] [--dir PATH] [--port N] [--guest-port N] [--allow-agents] | status | restart | stop'
const [action, ...args] = process.argv.slice(2)
const stopped = 'Parley UI is not running for this database.'

const running = 'UI already running or starting. Use parley daemon status.'
const socketName = 'control.sock'

function privateDirectory(path) {
  const info = lstatSync(path, { throwIfNoEntry: false })
  return info?.isDirectory() && info.uid === process.getuid() && !(info.mode & 0o077)
}

// SQLite releases this private lock even on a crash. Never lock the chat
// database, and never unlink a stale socket until we own the lock.
function acquire(file) {
  const lock = new DatabaseSync(file)
  try {
    lock.exec('BEGIN IMMEDIATE')
    return lock
  } catch (error) {
    lock.close()
    if (error.errcode !== 5) throw error
    return null
  }
}

function busy(directory) {
  const file = join(directory, socketName + '.lock')
  if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) return false
  const lock = acquire(file)
  if (!lock) return true
  lock.close()
  return false
}

function controlDirectory() {
  const db = realpathSync(process.env.PARLEY_DB)
  const id = createHash('sha256').update(db).digest('hex').slice(0, 32)
  const key = process.getuid() + '-' + id
  // Keep an existing daemon reachable across upgrades. Never create new
  // control files in shared temporary storage or trust another user's path.
  const legacy = '/tmp/parley-' + key
  if (privateDirectory(legacy) && busy(legacy)) {
    if (action === 'serve') throw new Error(running)
    return legacy
  }
  // A different HOME or a temporary directory cleanup must not move the lock.
  const directory = join(dirname(db), '.daemon-' + key)
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  if (!privateDirectory(directory))
    throw new Error('Unsafe daemon directory: ' + directory)
  return directory
}

async function serve(directory) {
  // Unix socket names have a short byte limit. Resolve them relative to
  // the private directory, restoring the project before starting the UI.
  const project = process.cwd()
  process.chdir(directory)
  const path = socketName
  const lock = acquire(path + '.lock')
  if (!lock) throw new Error(running)
  const stale = lstatSync(path, { throwIfNoEntry: false })
  if (stale) {
    if (!stale.isSocket()) throw new Error('Unexpected file at ' + path)
    const probe = connect(path)
    probe.setTimeout(3000, () => probe.destroy(new Error('Control socket is busy.')))
    try {
      await once(probe, 'connect')
      throw new Error('Another listener is using ' + path)
    } catch (error) {
      if (error.code !== 'ECONNREFUSED') throw error
      unlinkSync(path)
    }
  }

  process.chdir(project)
  const { dashboard } = await import('./restart.mjs')
  const { link, restart, stop } = await dashboard(args)
  let stopping = false, restarting = false
  const control = createServer({ allowHalfOpen: true }, socket => {
    socket.on('error', () => {})
    socket.setTimeout(3000, () => socket.destroy())
    let command = ''
    socket.on('data', data => {
      command += data
      if (command.length > 6) socket.destroy()
    })
    socket.once('end', async () => {
      if (stopping) return socket.destroy()
      if (command === 'status') return socket.end(link)
      if (restarting) return socket.end('Restart already in progress.')
      if (command === 'reload') {
        restarting = true
        socket.setTimeout(0)
        try {
          await restart()
          socket.end('Restarted Parley UI. Refresh your open tabs.')
        } catch (error) {
          socket.end('Restart failed. The previous UI is still running. ' + error.message)
        } finally {
          restarting = false
        }
        return
      }
      if (command !== 'stop') return socket.destroy()
      stopping = true
      // libuv removes a bound socket by its original, relative name.
      process.chdir(directory)
      control.close()
      stop()
      lock.close()
      // Other handles (such as detached agents) must not keep the UI alive.
      socket.end('Stopped Parley UI.', () => process.exit(0))
    })
  })
  process.chdir(directory)
  control.listen(path)
  await once(control, 'listening')
  process.chdir(project)
  process.send({ link })
}

function display(link) {
  console.log('Open ' + link + '\nKeep this local link private. Run parley daemon stop to stop the UI.')
}

async function start() {
  const child = fork(fileURLToPath(import.meta.url), ['serve', ...args], {
    detached: true, stdio: ['ignore', 'ignore', 'pipe', 'ipc']
  })
  let failure = ''
  child.stderr.on('data', data => { failure += data })
  const timer = setTimeout(() => child.kill(), 15000)
  try {
    const link = await new Promise((resolve, reject) => {
      child.once('message', message => resolve(message.link))
      child.once('error', reject)
      child.once('close', () => reject(new Error(failure.trim() || 'UI did not start.')))
    })
    child.disconnect()
    child.stderr.destroy()
    child.unref()
    display(link)
  } finally {
    clearTimeout(timer)
  }
}

async function request(directory) {
  process.chdir(directory)
  const client = connect(socketName)
  client.setTimeout(action === 'restart' ? 15000 : 3000, () => client.destroy(new Error('UI control timed out.')))
  client.end(action === 'restart' ? 'reload' : action)
  let reply = ''
  try {
    for await (const chunk of client) reply += chunk
  } catch (error) {
    if (!['ENOENT', 'ECONNREFUSED'].includes(error.code)) throw error
    if (busy(directory)) throw new Error('UI control is unreachable while the database has a running or starting daemon.')
    if (action === 'stop') return console.log(stopped)
    throw new Error(stopped)
  }
  if (action === 'status' && /^http:\/\/127\.0\.0\.1:\d+\/#\w{64}$/.test(reply)) display(reply)
  else if (action === 'stop' && reply === 'Stopped Parley UI.') console.log(reply)
  else if (action === 'restart' && reply.startsWith('Restarted Parley UI.')) console.log(reply)
  else if (action === 'restart' && !reply)
    throw new Error('This older daemon cannot restart in place. Run parley daemon stop, then parley daemon start with your usual options. Reissue guest links after this one-time upgrade.')
  else if (reply.startsWith('Restart')) throw new Error(reply)
  else throw new Error('Unexpected UI control response.')
}

try {
  if (action === 'serve' && process.send) {
    process.stderr.on('error', () => {}) // the starting terminal has disconnected
    await serve(controlDirectory())
  } else if (action === 'start') await start()
  else if (['status', 'restart', 'stop'].includes(action) && !args.length) await request(controlDirectory())
  else throw new Error(usage)
} catch (error) {
  console.error(error.message)
  process.exit(1)
}
