import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile, execFileSync, spawnSync } from 'node:child_process'
import { promisify } from 'node:util'
import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { chmodSync, cpSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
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
  assert.match(fails('restart', 'extra'), /Usage/)
  assert.match(fails('restart'), /not running/)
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
  assert.match(ok('restart'), /Restarted/)
  assert.equal(ok('status'), result)
  const after = await (await fetch(link.origin + '/state', { headers })).json()
  assert.equal(after.room, room)
  assert.equal(after.launchDir, undefined)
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
  const other = new URL((await (await admin('/invite')).json()).link)
  assert.equal((await fetch(newLink.origin + '/revoke', {
    method: 'POST', headers: { authorization: 'Bearer ' + newLink.hash.slice(1), origin: newLink.origin },
    body: JSON.stringify({ room, handle: 'Guest2' })
  })).status, 200)
  assert.match(ok('restart'), /Restarted/)
  assert.equal(ok('status'), restarted)
  const active = await (await readGuest()).json()
  assert.equal(active.viewer.handle, 'Guest1')
  assert.equal(active.room, room)
  assert.equal(active.launchDir, undefined)
  assert.equal((await fetch(guest.origin + '/state', { headers: { authorization: 'Bearer ' + other.hash.slice(1) } })).status, 403)
  const owner = { authorization: 'Bearer ' + newLink.hash.slice(1) }
  assert.equal((await fetch(guest.origin + '/state', { headers: owner })).status, 403)
  assert.equal((await (await fetch(newLink.origin + '/state', { headers: owner })).json()).launchDir, realpathSync(home))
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

test('restart picks up changed dependencies and keeps serving through a broken update', async t => {
  const home = mkdtempSync(join(tmpdir(), 'parley-upgrade-'))
  const env = { ...process.env, HOME: home, PARLEY_DB: join(home, '.local/share/parley/parley.db') }
  const root = fileURLToPath(new URL('../', import.meta.url))
  const run = (...args) => execFileSync(process.execPath, [join(home, 'ui/daemon.mjs'), ...args],
    { cwd: home, env, encoding: 'utf8', stdio: 'pipe', timeout: 15000 })
  t.after(() => {
    try { run('stop') } finally { rmSync(home, { recursive: true, force: true }) }
  })
  execFileSync('./setup.sh', { cwd: root, env })
  cpSync(join(root, 'ui'), join(home, 'ui'), { recursive: true })
  cpSync(join(root, 'assets/logo.png'), join(home, 'assets/logo.png'))
  const link = new URL(run('start', 'demo').split(/\s+/)[1])
  const headers = { authorization: 'Bearer ' + link.hash.slice(1) }
  const state = async () => (await fetch(link.origin + '/state', { headers })).json()
  const source = join(home, 'ui/room.mjs')
  const before = readFileSync(source, 'utf8')
  writeFileSync(source, 'throw new Error("Incomplete update")')
  assert.throws(() => run('restart'), /Restart failed/)
  assert.equal((await state()).room, 'demo')
  const script = join(home, 'ui/app.js')
  renameSync(script, script + '.away')
  assert.equal(await (await fetch(link.origin + '/app.js')).text(), readFileSync(script + '.away', 'utf8'))
  writeFileSync(source, before)
  assert.throws(() => run('restart'), /Restart failed/)
  renameSync(script + '.away', script)
  const sentinel = join(home, 'loaded')
  writeFileSync(source, before + '\nimport { writeFileSync } from "node:fs"; writeFileSync("loaded", "updated")\n')
  assert.match(run('restart'), /Restarted/)
  assert.equal(readFileSync(sentinel, 'utf8'), 'updated')
  // Exercise concurrent connections throughout the handoff, without a
  // client retry that might hide a dropped or duplicated message.
  const restart = promisify(execFile)(process.execPath, [join(home, 'ui/daemon.mjs'), 'restart'],
    { cwd: home, env, timeout: 15000 })
  const post = async body => {
    const result = await fetch(link.origin + '/post', {
      method: 'POST', headers, body: JSON.stringify({ room: 'demo', type: 'message', body })
    })
    assert.equal(result.status, 200)
    await result.json()
  }
  const send = async name => {
    for (let i = 0; i < 50; i++) await post(name + i)
  }
  const [result] = await Promise.all([restart, send('first'), send('second')])
  assert.match(result.stdout, /Restarted/)
  const after = await state()
  assert.equal(after.room, 'demo')
  assert.equal(after.messages.length, 100)
  assert.equal(new Set(after.messages.map(m => m.body)).size, 100)
})
