import { fork } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { isDeepStrictEqual } from 'node:util'

// Keep the lock, listener ports and credentials in one daemon session.
// A fresh child reads the entire updated module graph, including modules
// already imported by the previous HTTP server.
export async function dashboard(args) {
  let current, settings
  const listeners = []
  const session = { type: 'session', token: randomBytes(32).toString('hex') }
  async function listen(port) {
    const server = createServer({ pauseOnConnect: true }, socket => {
      if (!current?.connected) return socket.destroy()
      current.send('connection', socket, error => { if (error) socket.destroy() })
    })
    listeners.push(server)
    server.listen(port, '127.0.0.1')
    await once(server, 'listening')
    return server.address().port
  }

  async function restart() {
    const child = fork(new URL('./server.mjs', import.meta.url), args, {
      stdio: ['ignore', 'ignore', 'pipe', 'ipc']
    })
    let failure = ''
    child.stderr.on('data', chunk => { failure = (failure + chunk).slice(-2048) })
    const cancel = new AbortController()
    const timer = setTimeout(() => cancel.abort(), 10000)
    const receive = async source => (await once(source, 'message', { signal: cancel.signal }))[0]
    child.on('error', () => cancel.abort())
    child.once('exit', () => {
      if (child === current) process.exit(1)
      cancel.abort()
    })
    try {
      const next = await receive(child)
      if (!settings) {
        settings = next
        session.port = await listen(next.port)
        session.guestPort = next.guestPort === undefined ? session.port : await listen(Number(next.guestPort))
      } else if (!isDeepStrictEqual(settings, next)) {
        throw new Error('Database, workspace or startup options changed. Stop and start the daemon explicitly.')
      }
      let links = []
      if (current) {
        current.send('pause')
        links = (await receive(current)).links
      }
      child.send({ ...session, links })
      if (await receive(child) !== 'ready') throw new Error('Updated UI did not become ready.')
      const old = current
      current = child
      old?.disconnect()
    } catch (error) {
      child.kill()
      current?.send('resume')
      throw new Error(failure.trim() || error.message)
    } finally {
      clearTimeout(timer)
    }
  }
  await restart()
  return {
    link: 'http://127.0.0.1:' + session.port + '/#' + session.token,
    restart,
    stop() {
      for (const listener of listeners) listener.close()
      current.disconnect()
    }
  }
}
