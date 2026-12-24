import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { spawn, execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

test('loopback API interleaves CLI traffic and rejects foreign or stale writes', { timeout: 12000 }, async t => {
  const home = mkdtempSync(join(tmpdir(), 'parley-http-'))
  const env = { ...process.env, HOME: home, PARLEY_DB: join(home, '.local/share/parley/parley.db') }
  const cwd = fileURLToPath(new URL('../', import.meta.url))
  const cli = (...args) => execFileSync('./parley', args, { env, cwd, encoding: 'utf8' })
  execFileSync('./setup.sh', { env, cwd })
  const room = "one's room"
  const child = spawn(process.execPath, ['ui/server.mjs', room, '--dir', home],
    { cwd, env, stdio: ['ignore', 'pipe', 'inherit'] })
  t.after(async () => {
    if (child.kill()) await once(child, 'exit')
    rmSync(home, { recursive: true })
  })
  const link = new URL((await once(child.stdout, 'data'))[0].toString().split(/\s+/)[1])
  const headers = { authorization: 'Bearer ' + link.hash.slice(1) }
  const get = path => fetch(link.origin + path, { headers }).then(r => r.json())
  const post = (data, extra) => fetch(link.origin + '/post',
    { method: 'POST', headers: { ...headers, ...extra }, body: JSON.stringify(data) })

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
})
