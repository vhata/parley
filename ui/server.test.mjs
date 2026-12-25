import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { spawn, execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { get as httpGet } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import fakeProviders from './fake-providers.cjs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loopbackOrigin } from './loopback.mjs'

test('the UI accepts the browser origin with or without a default HTTP port', () => {
  assert.equal(loopbackOrigin(80), 'http://127.0.0.1')
  assert.equal(loopbackOrigin(8123), 'http://127.0.0.1:8123')
})

async function readLink(child) {
  const [line] = await Promise.race([
    once(child.stdout, 'data'),
    once(child, 'exit').then(() => { throw new Error('UI exited before printing its link') })
  ])
  return new URL(line.toString().split(/\s+/)[1])
}

async function startUI(t, ...options) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'parley-http-')))
  let child
  t.after(async () => {
    if (child?.kill()) await once(child, 'exit')
    rmSync(home, { recursive: true })
  })
  const env = { PATH: process.env.PATH, HOME: home, PARLEY_DB: join(home, '.local/share/parley/parley.db') }
  const cwd = fileURLToPath(new URL('../', import.meta.url))
  const cli = (...args) => execFileSync('./parley', args, { env, cwd, encoding: 'utf8' })
  execFileSync('./setup.sh', { env, cwd })
  const room = "one's room"
  child = spawn(process.execPath, ['ui/server.mjs', room, '--dir', home, ...options],
    { cwd, env: fakeProviders(env), stdio: ['ignore', 'pipe', 'inherit'] })
  const link = await readLink(child)
  const headers = { authorization: 'Bearer ' + link.hash.slice(1) }
  const get = path => fetch(link.origin + path, { headers }).then(r => r.json())
  const post = (data, extra) => fetch(link.origin + '/post',
    { method: 'POST', headers: { ...headers, ...extra }, body: JSON.stringify(data) })
  const create = (data, extra) => fetch(link.origin + '/create', {
    method: 'POST', headers: { ...headers, origin: link.origin, ...extra }, body: JSON.stringify(data)
  })
  return { cli, env, cwd, room, link, headers, get, post, create }
}

function request(link, path, body, origin = link.origin) {
  const headers = { authorization: 'Bearer ' + link.hash.slice(1), origin }
  return fetch(link.origin + path, { method: body ? 'POST' : 'GET', headers, body: JSON.stringify(body) })
}

async function secondUI(t, room, cwd, env) {
  const second = spawn(process.execPath, ['ui/server.mjs', room], { cwd, env, stdio: ['ignore', 'pipe', 'inherit'] })
  t.after(async () => { if (second.kill()) await once(second, 'exit') })
  return readLink(second)
}

test('decision clicks authenticate the actor and room and accept only the first answer across servers', async t => {
  const { cli, room, link, get, cwd, env } = await startUI(t, '--guest-port', '0')
  const ask = () => {
    cli('post', room, 'Pip', 'HUMAN DECISION | Start more agents?')
    const id = Number(cli('latest', room))
    cli('post', room, 'Moss', 'AGREE #' + id)
    return { room, id, choice: 'APPROVE' }
  }
  const first = ask()
  const { handle, link: url } = await (await request(link, '/invite', { room })).json()
  const guest = new URL(url)
  const decide = (who, data) => request(who, '/decide', data)
  for (const fields of [{ id: 0 }, { id: '1' }, { id: 1.5 }, { choice: 'APPROVE\nDECLINE #2' }, { choice: ['APPROVE'] }])
    assert.equal((await decide(link, { ...first, ...fields })).status, 400)
  assert.equal((await request(link, '/decide', first, guest.origin)).status, 403)
  assert.equal((await decide(guest, { ...first, room: 'other' })).status, 403)
  assert.equal((await decide(link, { ...first, room: 'other' })).status, 409)
  assert.equal((await decide(guest, { ...first, sender: 'human' })).status, 403)
  const response = await decide(link, { ...first, sender: handle, body: 'Other text' })
  assert.equal(response.status, 200)
  const { id } = await response.json()
  const last = (await get('/state')).messages.at(-1)
  assert.deepEqual([last.id, last.sender, last.body], [id, 'human', 'APPROVE #' + first.id])
  const peer = await secondUI(t, room, cwd, env)
  const second = ask()
  const results = await Promise.all([decide(link, second), decide(peer, { ...second, choice: 'DECLINE' })])
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409])
  const answers = (await get('/state')).messages.filter(m => m.sender === 'human' && m.id > id)
  assert.deepEqual(answers.map(m => m.body), [(results[0].ok ? 'APPROVE #' : 'DECLINE #') + second.id])
  const third = ask()
  cli('post', room, 'human', 'DECLINE #' + third.id)
  assert.equal((await decide(link, third)).status, 409)
})

test('personal links default to participants in one room with their own profile', async t => {
  const { cli, room, get, link, post } = await startUI(t, '--allow-agents')
  const other = 'private'
  cli('post', other, 'human', 'Private notes')
  assert.equal((await request(link, '/invite', { room })).status, 409)
  cli('post', room, 'Pip', 'HUMAN DECISION | Spend?')
  assert.equal((await request(link, '/invite', { room }, 'https://example.org')).status, 403)
  assert.equal((await request(link, '/avatar', { room, avatar: 'bad key' })).status, 400)
  assert.equal((await request(link, '/avatar', { room, avatar: 'fox' }, 'https://example.org')).status, 403)
  const invite = await request(link, '/invite', { room })
  assert.equal(invite.status, 200)
  const { handle, link: url } = await invite.json()
  const guest = new URL(url)
  assert.equal(guest.origin, link.origin)
  assert.notEqual(guest.hash, link.hash)
  const host = await get('/state')
  assert.deepEqual(host.viewer, { handle: 'human', role: 'owner', scoped: false })
  assert.deepEqual(host.guests, [handle])
  assert.deepEqual((await get('/state?room=private')).guests, [])
  const state = async () => (await request(guest, '/state')).json()
  const before = await state()
  assert.deepEqual(before.viewer, { handle, role: 'participant', scoped: true })
  assert.equal(before.room, room)
  assert.deepEqual(before.rooms.map(r => r.room), [room])
  assert.ok(host.launchDir)
  assert.equal(before.launchDir, undefined)
  assert.equal(before.guests, undefined)
  assert.deepEqual(before.messages.slice(-3).map(m => m.body),
    ['GUEST INVITED Guest1', 'GUEST ROLE participant Guest1', '@human invited Guest1'])
  assert.ok(!JSON.stringify(before).includes(guest.hash.slice(1)))
  const message = { room, type: 'message', body: '@Pip #2 Hello', sender: 'human' }
  for (const [path, data] of [
    ['/state?room=private'], ['/prompt?room=private'],
    ['/post', { ...message, room: other }], ['/rename', { room: other, name: 'Ada' }],
    ['/avatar', { room: other, avatar: 'fox' }],
    ['/post', { ...message, room: other, type: 'mission', base: 0 }],
    ['/invite', { room: other }], ['/revoke', { room: other, handle }], ['/create', { room: 'new' }],
    ['/create', { room, base: 0 }], ['/create', { room: other, base: 1, confirmed: true, codex: 1 }],
    ['/create', { room: 'launch', goal: 'Work', confirmed: true, codex: 1 }],
    ['/close', { room: other, base: 1 }], ['/archive', { room: other }], ['/reopen', { room: other }]
  ]) assert.equal((await request(guest, path, data)).status, 403, path)
  assert.equal((await request(guest, '/post', message, 'https://example.org')).status, 403)
  assert.equal((await request(guest, '/avatar', { room, avatar: '../image.png' })).status, 400)
  assert.equal((await request(guest, '/post', message)).status, 200)
  assert.equal((await request(guest, '/rename', { room, name: 'Ada', handle: 'human' })).status, 200)
  const after = await state()
  assert.deepEqual(after.viewer, before.viewer)
  assert.deepEqual(after.messages.slice(-2).map(m => [m.sender, m.body]),
    [[handle, message.body], ['@parley', 'RENAME Ada ' + handle]])
  for (const body of ['APPROVE #2', 'STATUS: WORKING\nDECLINE #2', 'AGREE #2', 'OBJECT #2',
    'DECISION | Launch', 'HUMAN DECISION | Launch', 'PROPOSAL | Done', 'SATISFIED #2',
    'CONCERNS #2', 'STATUS: RESOLVED #2'])
    assert.equal((await request(guest, '/post', { ...message, body })).status, 403, body)
  const mission = { ...message, type: 'mission', base: 0, body: 'Plan the work' }
  assert.equal((await request(guest, '/post', mission)).status, 403)
  assert.equal((await post(mission)).status, 200)
  assert.equal((await post({ ...message, body: 'APPROVE #2' })).status, 200)
  assert.equal((await state()).messages.at(-1).sender, 'human')
  cli('close', room)
  assert.equal((await request(guest, '/post', message)).status, 409)
  assert.equal((await request(link, '/invite', { room })).status, 409)
  assert.equal((await state()).rooms[0].closed, 1)
  cli('reopen', room)
  assert.equal((await request(guest, '/post', message)).status, 200)
  assert.equal((await request(link, '/revoke', { room: other, handle })).status, 404)
  assert.equal((await request(link, '/revoke', { room, handle })).status, 200)
  assert.equal((await request(guest, '/state')).status, 403)
  assert.equal((await request(guest, '/avatar', { room, avatar: 'fox' })).status, 403)
  assert.equal((await request(guest, '/post', message)).status, 403)
  assert.deepEqual((await get('/state')).messages.slice(-2).map(m => m.body),
    ['GUEST REMOVED Guest1', '@human revoked Guest1'])
  assert.deepEqual((await get('/state')).guests, [])
})

test('admins manage lower roles and room state with an attributed, stale-safe confirmation', async t => {
  const { cli, room, link, get } = await startUI(t, '--guest-port', '0')
  cli('post', room, 'human', 'Ready')
  const invite = async (who, options) => {
    const result = await request(who, '/invite', { room, ...options, sender: 'Pip' })
    assert.equal(result.status, 200)
    return new URL((await result.json()).link)
  }
  const admin = await invite(link, { role: 'admin' })
  const peer = await invite(admin, { role: 'viewer' })
  assert.equal(peer.origin, admin.origin)
  assert.equal((await request(admin, '/invite', { room, role: 'admin' })).status, 403)
  assert.equal((await request(admin, '/revoke', { room, handle: 'Guest1' })).status, 403)
  assert.equal((await request(admin, '/revoke', { room, handle: 'Guest2' })).status, 200)
  assert.equal((await request(peer, '/state')).status, 403)
  assert.equal((await request(admin, '/invite', { room, handle: 'Guest2' })).status, 403)
  const restored = await invite(link, { handle: 'Guest2' })
  assert.deepEqual((await get('/state')).messages.slice(-8).map(m => m.body), [
    'GUEST INVITED Guest2', 'GUEST ROLE viewer Guest2', '@Guest1 invited Guest2',
    'GUEST REMOVED Guest2', '@Guest1 revoked Guest2',
    'GUEST INVITED Guest2', 'GUEST ROLE viewer Guest2', '@human reissued Guest2'
  ])
  assert.equal((await (await request(restored, '/state')).json()).viewer.role, 'viewer')
  const member = await invite(admin)
  assert.equal((await request(admin, '/revoke', { room, handle: 'Guest3' })).status, 200)
  assert.equal((await request(member, '/state')).status, 403)
  assert.equal((await request(admin, '/post', { room, type: 'mission', body: 'Plan the work', base: 0 })).status, 200)
  assert.match(cli('mission', room), /by Guest1 at .*\nPlan the work/)
  const latest = () => Number(cli('latest', room))
  const change = (who, action, base = latest()) => request(who, '/' + action, { room, base, sender: 'Pip' })
  const base = latest()
  assert.equal((await change(admin, 'archive')).status, 409)
  assert.equal((await change(admin, 'reopen')).status, 409)
  assert.equal((await request(link, '/close', { room: 'missing', base: 0 })).status, 409)
  assert.equal(latest(), base)
  cli('post', room, 'Pip', 'Wait')
  assert.equal((await change(admin, 'close', base)).status, 409)
  assert.equal((await request(link, '/close', { room })).status, 409)
  const closed = await change(admin, 'close')
  assert.equal(closed.status, 200)
  assert.equal((await closed.json()).id, latest())
  assert.equal((await change(admin, 'close')).status, 409)
  assert.equal((await change(link, 'archive')).status, 200)
  assert.equal((await change(link, 'archive')).status, 409)
  assert.equal((await change(restored, 'reopen')).status, 403)
  assert.equal((await change(admin, 'reopen')).status, 200)
  const events = (await get('/state')).messages.slice(-6)
  assert.ok(events.every(m => m.sender === '@parley'))
  assert.deepEqual(events.map(m => m.body), [
    '@Guest1 closed the room', 'ROOM CLOSED', '@human archived the room', 'ROOM ARCHIVED',
    '@Guest1 reopened the room', 'ROOM REOPENED'
  ])
  assert.equal((await change(link, 'close')).status, 200)
  assert.equal((await change(admin, 'reopen')).status, 200)
})

test('only the owner can launch enabled, confirmed agents against the current room', async t => {
  for (const enabled of [false, true]) {
    const { cli, room, link, get } = await startUI(t, ...(enabled ? ['--allow-agents'] : []))
    cli('post', room, 'Pip', 'Ready')
    const admin = new URL((await (await request(link, '/invite', { room, role: 'admin' })).json()).link)
    const latest = () => Number(cli('latest', room))
    const base = latest()
    const launch = { room, confirmed: true, codex: 1, base }
    assert.equal((await request(link, '/create', { ...launch, confirmed: false })).status, 403)
    assert.equal((await request(link, '/create', launch, '')).status, 403)
    assert.equal((await request(link, '/create', launch)).status, enabled ? 400 : 403)
    assert.equal(latest(), base)
    if (!enabled) continue
    assert.equal((await request(admin, '/post', { room, type: 'message', body: 'Check this' })).status, 200)
    assert.equal((await request(link, '/create', launch)).status, 409)
    assert.equal((await request(admin, '/create', { ...launch, base: latest() })).status, 403)
    assert.equal((await request(link, '/create', { ...launch, base: latest() })).status, 400)
    cli('post', room, 'human', 'Review the change')
    const start = await request(link, '/create', { ...launch, base: latest() })
    assert.equal(start.status, 200)
    assert.deepEqual(await start.json(), { started: 1, failed: 0 })
    for (let i = 0; i < 100; i++) {
      const { messages } = await get('/state')
      if (messages.some(m => m.body === 'Checking in from codex')) return
      await delay(30)
    }
    assert.fail('Fake provider never checked in')
  }
})

test('only the owner grants roles and both servers honor changes on existing links', async t => {
  const { room, link, cli, cwd, env } = await startUI(t, '--allow-agents')
  cli('post', room, 'human', 'Ready')
  const owner = await secondUI(t, room, cwd, env)
  const { handle, link: personal } = await (await request(link, '/invite', { room, role: 'viewer' })).json()
  const guest = new URL(personal)
  const role = (who, role, target = handle) => request(who, '/role', { room, role, handle: target })
  for (const bad of ['owner', 'guest', null, ['admin'], 'Admin']) {
    assert.equal((await role(link, bad)).status, 400)
    assert.equal((await request(link, '/invite', { room, role: bad })).status, 400)
  }
  for (const target of ['human', 'Guest99', 'guest1', [handle]])
    assert.equal((await role(owner, 'admin', target)).status, 409)
  assert.equal((await request(link, '/role', { room, handle, role: 'admin' }, '')).status, 403)
  const message = { room, type: 'message', body: 'Can I help?', role: 'owner' }
  for (const [index, current] of ['viewer', 'admin', 'participant', 'viewer'].entries()) {
    if (index) assert.equal((await role(owner, current)).status, 200)
    const state = await (await request(guest, '/state')).json()
    assert.deepEqual(state.viewer, { role: current, handle, scoped: true })
    assert.equal(state.launchDir, undefined)
    assert.deepEqual(state.guests, current === 'admin' ? [handle] : undefined)
    const base = state.rooms[0].latest
    const denied = [
      ['/workspace'], ['/prompt'], ['/decide', { room, id: 1, choice: 'APPROVE' }],
      ['/create', { room, base, codex: 1, confirmed: true }],
      ['/role', { room, handle, role: 'admin' }], ['/post', { ...message, body: 'APPROVE #1' }]
    ]
    if (current !== 'admin') denied.push(['/invite', { room }], ['/revoke', { room, handle }],
      ['/revoke', { room, handle: 'Guest99' }],
      ['/close', { room, base }], ['/post', { ...message, type: 'mission', base: 0 }])
    for (const [path, body] of denied)
      assert.equal((await request(guest, path, body)).status, 403, current + ' ' + path)
    assert.equal(Number(cli('latest', room)), base)
    for (const [path, body] of [['/post', message], ['/rename', { room, name: 'Reed' }],
      ['/avatar', { room, avatar: 'owl', handle: 'human' }]])
      assert.equal((await request(guest, path, body)).status, current === 'viewer' ? 403 : 200)
  }
  assert.match(cli('read', room), /AVATAR owl Guest1/)
  cli('close', room)
  assert.equal((await role(link, 'admin')).status, 409)
})

test('only historical guest handles can be reissued, replacing earlier links across servers', async t => {
  const { cli, room, link, get, env, cwd } = await startUI(t)
  cli('post', room, 'Pip', 'Ready')
  const first = await (await request(link, '/invite', { room })).json()
  const guest = new URL(first.link)
  const identity = { room, handle: first.handle }
  for (const handle of ['human', '@parley', 'Pip', 'Guest9', 'guest1', null, [first.handle], first.handle])
    assert.equal((await request(link, '/invite', { room, handle })).status, 409)
  assert.equal((await request(guest, '/post', { room, type: 'message', body: 'Hello' })).status, 200)
  assert.equal((await request(guest, '/rename', { room, name: 'Ren' })).status, 200)

  const host = await secondUI(t, room, cwd, env)
  const next = await (await request(host, '/invite', identity)).json()
  assert.equal(next.handle, first.handle)
  const fresh = new URL(next.link)
  assert.notEqual(guest.hash, fresh.hash)
  assert.equal((await request(guest, '/state')).status, 403)
  assert.equal((await request(guest, '/rename', { room, name: 'Late' })).status, 403)
  assert.deepEqual((await get('/state')).guests, [])
  assert.equal((await request(link, '/revoke', identity)).status, 404)
  const state = await (await request(fresh, '/state')).json()
  assert.equal(state.viewer.handle, first.handle)
  assert.deepEqual(state.messages.slice(-5).map(m => m.body),
    ['Hello', 'RENAME Ren Guest1', 'GUEST INVITED Guest1', 'GUEST ROLE participant Guest1', '@human reissued Guest1'])
  assert.equal((await request(host, '/revoke', identity)).status, 200)
  cli('close', room)
  assert.equal((await request(link, '/invite', identity)).status, 409)
  cli('reopen', room)
  const restored = await (await request(link, '/invite', identity)).json()
  assert.equal(restored.handle, first.handle)
  assert.equal((await request(new URL(restored.link), '/state')).status, 200)
  assert.equal((await request(guest, '/state')).status, 403)
  assert.equal((await request(fresh, '/state')).status, 403)
})

test('guest port never accepts host credentials and a closed room can revoke read access', async t => {
  const { cli, room, get, link } = await startUI(t, '--guest-port', '0')
  cli('post', room, 'human', 'Please review')
  const invite = await (await request(link, '/invite', { room })).json()
  const guest = new URL(invite.link)
  assert.equal(guest.hostname, '127.0.0.1')
  assert.notEqual(guest.origin, link.origin)
  assert.equal((await request(guest, '/state')).status, 200)
  assert.equal((await request(guest, '/state', undefined, link.origin)).status, 403)
  assert.equal((await request(new URL('/' + link.hash, guest), '/state')).status, 403)
  assert.equal((await request(new URL('/' + guest.hash, link), '/state')).status, 403)
  cli('close', room)
  assert.equal((await request(link, '/revoke', { room, handle: invite.handle })).status, 200)
  assert.equal((await request(guest, '/state')).status, 403)
  assert.equal((await get('/state')).messages.at(-1).body, 'ROOM CLOSED')
})

test('revoking one personal link preserves the other guests and identically named guests elsewhere', async t => {
  const { cli, room, link, get } = await startUI(t)
  const other = 'archive'
  const invite = async room => new URL((await (await request(link, '/invite', { room })).json()).link)
  cli('post', room, 'human', 'Here')
  cli('post', other, 'human', 'There')
  const first = await invite(room)
  const second = await invite(room)
  const elsewhere = await invite(other)
  assert.deepEqual((await get('/state')).guests, ['Guest1', 'Guest2'])
  assert.equal((await request(link, '/revoke', { room, handle: 'Guest1' })).status, 200)
  assert.equal((await request(first, '/state')).status, 403)
  assert.deepEqual((await get('/state')).guests, ['Guest2'])
  for (const [guest, target, handle] of [[second, room, 'Guest2'], [elsewhere, other, 'Guest1']]) {
    const post = { room: target, type: 'message', body: 'Still here', handle: 'human' }
    assert.equal((await request(guest, '/post', post)).status, 200)
    const state = await (await request(guest, '/state')).json()
    assert.equal(state.room, target)
    assert.equal(state.messages.at(-1).sender, handle)
  }
})

test('the name editor can only set the human display name in an open room', async t => {
  const { cli, room, get, link, headers } = await startUI(t)
  cli('post', room, 'Pip', 'Hello')
  const rename = (name, origin = link.origin) => fetch(link.origin + '/rename', {
    method: 'POST', headers: { ...headers, origin }, body: JSON.stringify({ room, sender: 'Pip', name })
  })
  assert.equal((await rename('Jo', 'https://example.org')).status, 403)
  assert.equal((await rename('Bad\nName')).status, 400)
  assert.equal((await rename('Pip')).status, 409)
  assert.equal((await rename('Jo')).status, 200)
  assert.deepEqual((await get('/state')).messages.map(m => m.body), ['Hello', 'RENAME Jo human'])
  cli('close', room)
  assert.equal((await rename('Fox')).status, 409)
})

test('loopback API interleaves CLI traffic and rejects foreign or stale writes', { timeout: 12000 }, async t => {
  const { cli, env, cwd, room, link, headers, get, post, create } = await startUI(t)
  // fetch supplies the URL's Host automatically. Use node:http to send a different one.
  const requestWithHost = httpGet(link.origin + '/state', { headers: { ...headers, host: 'example.org' } })
  const [response] = await once(requestWithHost, 'response')
  response.resume()
  assert.equal(response.statusCode, 403)
  assert.equal((await fetch(link.origin + '/state')).status, 403)
  assert.equal((await fetch(link.origin + '/server.mjs', { headers })).status, 404)
  assert.equal((await get('/state')).room, room)
  const request = '/prompt?room=' + encodeURIComponent(room)
  assert.equal((await get(request)).prompt, cli('prompt', room))
  assert.equal((await get(request + '&workflow=1')).prompt, cli('prompt', room, '--workflow'))
  assert.equal((await get(request + '&workflow=0')).prompt, cli('prompt', room))
  const edit = { room, type: 'mission', base: 0, body: 'Proof first' }
  assert.equal((await post(edit, { origin: 'https://example.org' })).status, 403)
  assert.equal((await post(edit, { authorization: '' })).status, 403)
  assert.equal((await post(edit)).status, 200)
  assert.equal((await post(edit)).status, 409)
  assert.equal((await post({ room, type: 'message', body: 'Show me.' })).status, 200)
  assert.match(cli('read', room), /Show me\./)
  execFileSync('./parley', ['post', room, 'Finch'], { env, cwd, input: 'Checking' })
  const state = await get('/state?after=2')
  assert.deepEqual(state.messages.map(m => m.body), ['Checking'])
  cli('close', room)
  assert.equal((await post({ room, type: 'message', body: 'Late' })).status, 409)
  assert.equal((await get('/state')).rooms[0].closed, 1)
  const start = { room: 'New', goal: 'Aim', claude: 1, confirmed: true }
  assert.equal((await create(start, { authorization: '' })).status, 403)
  assert.equal((await create(start, { origin: 'https://example.org' })).status, 403)
  assert.equal((await create(start)).status, 403)
  for (const count of [-1, 0.5, '1', 7])
    assert.equal((await create({ ...start, claude: count })).status, 400)
  assert.equal(cli('latest', start.room).trim(), '0')
  assert.equal((await create({ room: start.room })).status, 200)
  assert.equal((await create({ room: start.room })).status, 409)
  assert.match(cli('read', start.room), /ROOM CREATED/)
})

test('only a confirmed same-origin creation starts the fake provider', { timeout: 12000 }, async t => {
  const { cli, create, get } = await startUI(t, '--allow-agents')
  const data = { room: 'new', goal: 'Check the fix', claude: 1, confirmed: true }
  assert.equal((await create({ ...data, confirmed: false })).status, 403)
  assert.equal((await create(data, { origin: '' })).status, 403)
  assert.equal(cli('latest', data.room).trim(), '0')
  const response = await create(data)
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { started: 1, failed: 0 })
  assert.equal((await create(data)).status, 409)
  for (let i = 0; i < 100; i++) {
    const { messages } = await get('/state?room=new')
    if (messages.some(m => m.body.startsWith('AGENT EXITED claude'))) {
      const request = messages.find(m => m.body.startsWith('AGENTS REQUESTED'))
      const posts = messages.filter(m => m.body === 'Checking in from claude')
      assert.equal(posts.length, 1)
      const handle = posts[0].sender
      assert.match(handle, /^[A-Z][a-z]{1,7}$/)
      assert.equal(request.body, 'AGENTS REQUESTED · Claude 1 · Codex 0 · ' + handle)
      assert.ok(messages.some(m => m.body === 'AGENT STARTED claude ' + handle && m.id > request.id))
      assert.ok(messages.some(m => m.body === 'AGENT EXITED claude ' + handle + ' (exit 0)'))
      return
    }
    await delay(30)
  }
  assert.fail('The fake provider did not exit')
})
