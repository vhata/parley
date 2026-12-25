import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { launchAgents } from './launcher.mjs'
import { workspace } from './workspace.mjs'

function fixture(t) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'parley-launch-')))
  const dir = join(home, 'project with spaces')
  const bin = join(home, 'bin')
  const data = join(home, '.local/share/parley')
  const db = join(data, 'parley.db')
  for (const path of [dir, bin, data]) mkdirSync(path, { recursive: true })
  writeFileSync(db, '')
  const original = process.env
  // No real agents, credentials or developer settings on the child PATH.
  process.env = { HOME: home, PATH: bin, PARLEY_DB: db }
  t.after(() => {
    process.env = original
    rmSync(home, { recursive: true })
  })
  function stub(name, tail = '') {
    writeFileSync(join(bin, name), `#!/bin/sh
out="$HOME/$PARLEY_HANDLE"
printf '%s\\n' "$0" "$PWD" "$PARLEY_ROOM" "$PARLEY_DB" "$(command -v parley)" "$@" > "$out.args"
/bin/cat > "$out.prompt"
echo private-data >&2
${tail}
`, { mode: 0o700 })
  }
  const events = []
  const options = { room: "it's $(not a command)", dir, claude: 0, codex: 0, handles: ['Pip'],
    prompt: "Join my room\n'$(not a command)'\n", record: body => events.push(body) }
  async function waitForExits(n) {
    for (let i = 0; i < 200; i++) {
      if (events.filter(e => e.startsWith('AGENT EXITED')).length === n) return
      await delay(20)
    }
    assert.fail('Expected agent exits, received ' + JSON.stringify(events))
  }
  return { home, bin, data, db, options, stub, events, waitForExits }
}

test('a mixed team gets individual handles, the project, database and exact stdin invitation', async t => {
  const { home, bin, data, db, options, stub, events, waitForExits } = fixture(t)
  for (const kind of ['claude', 'codex'])
    stub(kind, 'i=0; while [ ! -e "$HOME/ready" ]; do i=$((i+1)); [ "$i" -lt 80 ] || exit 1; /bin/sleep 0.05; done')
  const reserved = ['Pip', 'Moss', 'Toad2']
  const result = await launchAgents({ ...options, claude: 1, codex: 2, handles: reserved })
  assert.deepEqual(result, { started: 3, failed: 0 })
  assert.equal(events.length, 3)
  writeFileSync(join(home, 'ready'), '')
  await waitForExits(3)
  const handles = new Set()
  for (const event of events.slice(0, 3)) {
    assert.match(event, /^AGENT STARTED (claude|codex) \S+$/)
    const [, , kind, handle] = event.split(' ')
    assert.equal(kind, handle === 'Pip' ? 'claude' : 'codex')
    handles.add(handle)
    const args = readFileSync(join(home, handle + '.args'), 'utf8').trimEnd().split('\n')
    const cli = fileURLToPath(new URL('../parley', import.meta.url))
    assert.deepEqual(args, [join(bin, kind), options.dir, options.room, db, cli,
      ...kind === 'codex' ? ['exec', '--add-dir', data, '-'] : ['--print']])
    const text = readFileSync(join(home, handle + '.prompt'), 'utf8')
    assert.ok(text.startsWith('Your assigned Parley handle is ' + handle + '.'))
    assert.ok(text.endsWith(options.prompt))
    assert.ok(events.includes(`AGENT EXITED ${kind} ${handle} (exit 0)`))
  }
  assert.deepEqual(handles, new Set(reserved))
})

test('agents see the same repository as the workspace when started from a Git hook', async t => {
  const git = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
  const { home, bin, options, stub, waitForExits } = fixture(t)
  symlinkSync(git, join(bin, 'git'))
  const other = join(home, 'other')
  execFileSync('git', ['init', '-q', '-b', 'other', other])
  execFileSync('git', ['init', '-q', '-b', 'chosen', options.dir])
  Object.assign(process.env, {
    GIT_DIR: join(other, '.git'), GIT_WORK_TREE: other, GIT_INDEX_FILE: join(other, '.git/index')
  })
  assert.equal((await workspace(options.dir)).branch, 'chosen')
  stub('codex', 'git rev-parse --show-toplevel > "$HOME/root"\ngit rev-parse --git-path index > "$HOME/index"')
  await launchAgents({ ...options, codex: 1 })
  await waitForExits(1)
  assert.equal(readFileSync(join(home, 'root'), 'utf8').trim(), options.dir)
  assert.equal(readFileSync(join(home, 'index'), 'utf8').trim(), '.git/index')
  assert.equal(process.env.GIT_WORK_TREE, other)
})

test('agents retain Git policy and configuration but drop repository overrides', async t => {
  const { home, bin, options, stub, waitForExits } = fixture(t)
  const policy = {
    GIT_ALLOW_PROTOCOL: '', GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_GLOBAL: join(home, 'config'), GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'protocol.file.allow', GIT_CONFIG_VALUE_0: 'never'
  }
  const local = {
    GIT_COMMON_DIR: '/other', GIT_INDEX_FILE: '/other/index', GIT_OBJECT_DIRECTORY: '/other/objects',
    GIT_ALTERNATE_OBJECT_DIRECTORIES: '/other/alternates', GIT_PREFIX: 'other/'
  }
  Object.assign(process.env, policy, local)
  symlinkSync(process.execPath, join(bin, 'node'))
  stub('claude', 'node -p "JSON.stringify(process.env)" > "$HOME/agent.json"')
  await launchAgents({ ...options, claude: 1 })
  await waitForExits(1)
  const child = JSON.parse(readFileSync(join(home, 'agent.json'), 'utf8'))
  for (const [key, value] of Object.entries(policy)) assert.equal(child[key], value, key)
  for (const key of Object.keys(local)) assert.equal(child[key], undefined, key)
})

test('reports missing executables and unsuccessful exits without sharing child output', async t => {
  const { options, stub, events, waitForExits } = fixture(t)
  stub('claude', 'exit 42')
  assert.deepEqual(await launchAgents({ ...options, claude: 1, codex: 1, handles: ['Pip', 'Moss'] }),
    { started: 1, failed: 1 })
  await waitForExits(1)
  assert.ok(events.some(e => e.startsWith('AGENT FAILED codex Moss ')))
  assert.ok(events.includes('AGENT EXITED claude Pip (exit 42)'))
  assert.doesNotMatch(events.join('\n'), /private-data/)
})

test('a relative PATH entry cannot supply an agent from the watched project', async t => {
  const { bin, options, stub, events, waitForExits } = fixture(t)
  stub('codex')
  symlinkSync(join(bin, 'codex'), join(options.dir, 'codex'))
  process.env.PATH = '.:' + bin
  await launchAgents({ ...options, codex: 1 })
  await waitForExits(1)
  const handle = events[0].split(' ')[3]
  assert.equal(readFileSync(join(process.env.HOME, handle + '.args'), 'utf8').split('\n')[0], join(bin, 'codex'))
})

test('provider lookup skips directories and non-executable files before a valid command', async t => {
  const { home, bin, options, stub, events, waitForExits } = fixture(t)
  const first = join(home, 'first')
  const second = join(home, 'second')
  mkdirSync(join(first, 'claude'), { recursive: true })
  mkdirSync(second)
  writeFileSync(join(second, 'claude'), '', { mode: 0o600 })
  stub('claude')
  process.env.PATH = [first, second, bin].join(':')
  assert.deepEqual(await launchAgents({ ...options, claude: 1 }), { started: 1, failed: 0 })
  await waitForExits(1)
  const handle = events[0].split(' ')[3]
  assert.equal(readFileSync(join(home, handle + '.args'), 'utf8').split('\n')[0], join(bin, 'claude'))
})

test('custom and symlinked data directories never get extra Codex write access', async t => {
  const { home, data, db, options, stub, events, waitForExits } = fixture(t)
  stub('codex')
  const custom = join(home, 'custom')
  mkdirSync(custom)
  writeFileSync(join(custom, 'parley.db'), '')
  rmSync(data, { recursive: true })
  symlinkSync(custom, data)
  for (const file of [db, join(custom, 'parley.db')]) {
    process.env.PARLEY_DB = file
    await launchAgents({ ...options, codex: 1 })
  }
  await waitForExits(2)
  for (const event of events.filter(e => e.startsWith('AGENT STARTED'))) {
    const handle = event.split(' ')[3]
    assert.doesNotMatch(readFileSync(join(home, handle + '.args'), 'utf8'), /--add-dir/)
  }
})

test('rejects invalid counts before launching any process', async t => {
  const { options, events } = fixture(t)
  for (const claude of [-1, 0.5, '1', 6]) {
    await assert.rejects(launchAgents({ ...options, claude, codex: 1 }), RangeError)
  }
  await assert.rejects(launchAgents({ ...options, claude: 2 }), RangeError)
  assert.deepEqual(events, [])
})
