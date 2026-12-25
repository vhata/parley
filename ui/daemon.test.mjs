import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'

test('daemon detaches, reports a live private link and stops only its own UI', { timeout: 30000 }, async t => {
  const root = fileURLToPath(new URL('../', import.meta.url))
  const home = mkdtempSync(join(tmpdir(), 'parley-daemon-long-project-directory-'))
  const db = join(home, '.local/share/parley/parley.db')
  const env = { ...process.env, HOME: home, PARLEY_DB: db }
  execFileSync('./setup.sh', { cwd: root, env })
  const id = createHash('sha256').update(realpathSync(db)).digest('hex').slice(0, 32)
  const legacy = '/tmp/parley-' + process.getuid() + '-' + id
  const directory = join(home, '.local/share/parley', '.daemon-' + process.getuid() + '-' + id)
  const path = join(directory, 'control.sock')
  const run = (...args) => spawnSync(process.execPath, [join(root, 'ui/daemon.mjs'), ...args],
    { cwd: home, env, encoding: 'utf8', timeout: 5000 })
  const ok = (...args) => {
    const result = run(...args)
    assert.equal(result.status, 0, result.stderr || result.error?.message)
    return result.stdout
  }
  const fails = (...args) => {
    const result = run(...args)
    assert.equal(result.status, 1, result.stderr || result.error?.message)
    return result.stderr
  }
  // A pre-existing unsuitable temp directory must not prevent startup.
  mkdirSync(legacy, { mode: 0o700 })
  chmodSync(legacy, 0o755)
  t.after(() => {
    run('stop')
    rmSync(legacy, { force: true, recursive: true })
    rmSync(home, { force: true, recursive: true })
  })

  assert.match(fails('status'), /not running/)
  assert.match(fails('stop', 'extra'), /Usage/)
  assert.match(fails('start', '--dir', 'absent'), /ENOENT/)
  assert.match(fails('start', '--port', '65536'), /Usage/)
  assert.match(fails('start', '--guest-port', '-1'), /Usage/)
  const room = "launch & review one's room"
  writeFileSync(join(home, 'control.sock'), 'unrelated file in the working directory')
  const result = ok('start', room, '--dir', '.', '--port', '0')
  const link = new URL(result.split(/\s+/)[1])
  const headers = { authorization: 'Bearer ' + link.hash.slice(1) }
  assert.equal(link.hostname, '127.0.0.1')
  assert.equal(lstatSync(directory).mode & 0o777, 0o700)
  assert.equal((await fetch(link.origin + '/state')).status, 403)
  const state = await (await fetch(link.origin + '/state', { headers })).json()
  assert.equal(state.room, room)
  assert.equal(state.launchDir, undefined)
  const project = await (await fetch(link.origin + '/workspace', { headers })).json()
  assert.equal(project.name, basename(home))
  assert.match(fails('start', 'other'), /already running/)
  assert.equal(ok('status'), result)

  rmSync(legacy, { recursive: true })
  assert.equal(ok('status'), result)
  assert.match(fails('start'), /already running/)
  // A temporarily missing socket must not look like a stopped server.
  renameSync(path, path + '.away')
  try {
    assert.match(fails('status'), /unreachable/)
    assert.match(fails('stop'), /unreachable/)
    assert.match(fails('start'), /already running/)
  } finally {
    renameSync(path + '.away', path)
  }

  // Alternate paths to the same database must find the same process.
  env.PARLEY_DB = join(home, 'alias')
  symlinkSync(db, env.PARLEY_DB)
  env.HOME = join(home, 'other')
  mkdirSync(env.HOME)
  assert.equal(ok('status'), result)
  assert.match(fails('start'), /already running/)
  assert.match(ok('stop'), /Stopped/)
  assert.equal(lstatSync(join(home, 'control.sock')).isFile(), true)
  await assert.rejects(fetch(link.origin + '/state', { headers }))
  assert.match(ok('stop'), /not running/)
  assert.match(fails('status'), /not running/)

  // An existing owner-only legacy lock is respected across an upgrade.
  mkdirSync(legacy, { mode: 0o700 })
  const prior = new DatabaseSync(join(legacy, 'control.sock.lock'))
  try {
    prior.exec('BEGIN IMMEDIATE')
    assert.match(fails('start'), /already running/)
    assert.match(fails('status'), /unreachable/)
  } finally {
    prior.close()
  }
  chmodSync(directory, 0o755)
  assert.match(fails('start'), /Unsafe daemon directory/)
  chmodSync(directory, 0o700)

  // Reproduce an exit without the control server closing its Unix socket.
  execFileSync(process.execPath, ['-e',
    "require('node:net').createServer().listen('control.sock', () => process.exit(0))"], { cwd: directory, env })
  assert.equal(lstatSync(path).isSocket(), true)
  const restarted = ok('start', '--allow-agents', '--dir', home, '--guest-port', '0')
  assert.notEqual(restarted, result)
  const newLink = new URL(restarted.split(/\s+/)[1])
  const response = await fetch(newLink.origin + '/state', {
    headers: { authorization: 'Bearer ' + newLink.hash.slice(1) }
  })
  assert.equal((await response.json()).launchDir, realpathSync(home))
  const admin = path => fetch(newLink.origin + path, {
    method: 'POST', headers: { authorization: 'Bearer ' + newLink.hash.slice(1), origin: newLink.origin },
    body: JSON.stringify({ room })
  })
  assert.equal((await admin('/create')).status, 200)
  const guest = new URL((await (await admin('/invite')).json()).link)
  assert.notEqual(guest.origin, newLink.origin)
  const readGuest = () => fetch(guest.origin + '/state', { headers: { authorization: 'Bearer ' + guest.hash.slice(1) } })
  assert.equal((await readGuest()).status, 200)
  ok('stop')
  await assert.rejects(readGuest())
  // The host can restore the identity after a restart, never the old secret.
  const again = new URL(ok('start').split(/\s+/)[1])
  const restore = await fetch(again.origin + '/invite', {
    method: 'POST', headers: { authorization: 'Bearer ' + again.hash.slice(1), origin: again.origin },
    body: JSON.stringify({ room, handle: 'Guest1' })
  })
  const restored = await restore.json()
  assert.equal(restored.handle, 'Guest1')
  const fresh = new URL(restored.link)
  assert.notEqual(fresh.hash, guest.hash)
  for (const [token, status] of [[guest.hash, 403], [fresh.hash, 200]]) {
    const response = await fetch(again.origin + '/state', { headers: { authorization: 'Bearer ' + token.slice(1) } })
    assert.equal(response.status, status)
  }
  ok('stop')
  // A stale record can never be used to signal an arbitrary PID.
  writeFileSync(path, String(process.pid))
  assert.match(fails('start'), /Unexpected file/)
  assert.equal(lstatSync(path).isFile(), true)
})
