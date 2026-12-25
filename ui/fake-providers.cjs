// The browser and HTTP suites share the same isolated provider environment.
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { accessSync, constants, readFileSync, realpathSync, symlinkSync, writeFileSync } = require('node:fs')
const { delimiter, isAbsolute, join } = require('node:path')

module.exports = function fakeProviders(env) {
  // The launcher ignores relative PATH entries. Keep only this absolute
  // directory so a broken stub can never fall through to a real provider.
  const bin = join(env.HOME, 'bin')
  assert.ok(isAbsolute(bin) && !bin.includes(delimiter))
  for (const tool of ['bash', 'cat', 'dirname', 'git', 'od', 'readlink', 'sed', 'sqlite3', 'tr']) {
    const path = execFileSync('/bin/sh', ['-c', 'command -v "$1"', 'sh', tool], { env, encoding: 'utf8' }).trimEnd()
    assert.ok(isAbsolute(path), 'Expected absolute executable path for ' + tool)
    symlinkSync(path, join(bin, tool))
  }
  symlinkSync(process.execPath, join(bin, 'node'))
  const serverEnv = { ...env, PATH: bin }
  for (const tool of ['claude', 'codex']) {
    const path = join(bin, tool)
    const stub = `#!/bin/sh
cat > "$HOME/${tool}.prompt"
parley post "$PARLEY_ROOM" "$PARLEY_HANDLE" "Checking in from ${tool}"
`
    writeFileSync(path, stub, { mode: 0o700, flag: 'wx' })
    accessSync(path, constants.X_OK)
    assert.equal(realpathSync(path), path)
    assert.equal(readFileSync(path, 'utf8'), stub)
  }
  return serverEnv
}
