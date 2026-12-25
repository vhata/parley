import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { accessSync, constants, realpathSync } from 'node:fs'
import { delimiter, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const checkout = fileURLToPath(new URL('../', import.meta.url))

// Hooks can point Git at another checkout, index or object store. Agents
// still need the operator's own configuration and protocol restrictions.
const repositoryOverrides = [
  'GIT_DIR', 'GIT_WORK_TREE', 'GIT_IMPLICIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_PREFIX',
  'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_QUARANTINE_PATH', 'GIT_GRAFT_FILE', 'GIT_SHALLOW_FILE', 'GIT_REPLACE_REF_BASE', 'GIT_NAMESPACE'
]

// Resolve providers from the operator's PATH before changing directory or
// adding the checkout. A relative entry could name code in the project.
function executable(kind, dirs) {
  for (const dir of dirs) {
    const file = join(dir, kind)
    try { accessSync(file, constants.X_OK) } catch { continue }
    return file
  }
}

function codexArgs(db) {
  // SQLite also writes journal files beside the database. Never extend
  // access to a custom directory or follow a symlink to another location.
  if (!process.env.HOME) return ['exec', '-']
  const dir = join(process.env.HOME, '.local/share/parley')
  if (db === join(dir, 'parley.db') && realpathSync(db) === db)
    return ['exec', '--add-dir', dir, '-']
  return ['exec', '-']
}

// Only the human-confirmed server route calls this. The room and invitation
// are data. Neither can supply an executable, flags or a shell command.
export async function launchAgents({ room, dir, prompt, claude, codex, record }) {
  if (![claude, codex].every(n => Number.isInteger(n) && n >= 0) || claude + codex > 6)
    throw new RangeError('Choose up to six agents.')
  const db = resolve(process.env.PARLEY_DB)
  const dirs = (process.env.PATH ?? '').split(delimiter).filter(isAbsolute)
  const env = { ...process.env, PARLEY_DB: db, PARLEY_ROOM: room,
    PATH: [checkout, ...dirs].join(delimiter) }
  for (const key of repositoryOverrides) delete env[key]

  function start(kind) {
    const handle = kind + '-' + randomBytes(6).toString('hex')
    const input = `Your assigned Parley handle is ${handle}. Use this handle for every post in place of YOUR_HANDLE. Use the parley command on PATH with the inherited PARLEY_DB.\n\n${prompt}`
    function report(event, detail = '') {
      // Exit events can arrive long after the HTTP request has ended.
      try { record(`AGENT ${event} ${kind} ${handle}${detail}`) }
      catch { console.error('Parley could not record an agent event.') }
    }
    return new Promise(resolveStart => {
      function failed(error) {
        report('FAILED', error.code === 'ENOENT' ? ' (command or directory not found)' : ' (could not start)')
        resolveStart(false)
      }
      let child
      try {
        const command = executable(kind, dirs)
        if (!command) return failed({ code: 'ENOENT' })
        const args = kind === 'codex' ? codexArgs(db) : ['--print']
        child = spawn(command, args, {
          cwd: dir, env: { ...env, PARLEY_HANDLE: handle },
          detached: true, stdio: ['pipe', 'ignore', 'ignore']
        })
      } catch (error) { return failed(error) }
      child.once('error', failed)
      child.once('spawn', () => {
        report('STARTED')
        child.stdin.on('error', () => report('FAILED', ' (could not deliver invitation)'))
        child.stdin.end(input)
        child.unref()
        resolveStart(true)
      })
      child.once('exit', (code, signal) => report('EXITED', ` (${signal ?? 'exit ' + code})`))
    })
  }

  const results = await Promise.all(Array.from({ length: claude + codex },
    (_, i) => start(i < claude ? 'claude' : 'codex')))
  const started = results.filter(Boolean).length
  return { started, failed: results.length - started }
}
