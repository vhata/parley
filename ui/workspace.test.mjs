import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { workspace } from './workspace.mjs';

function fixture(t) {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), 'parley-')));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const dir = join(temp, 'work dir');
  mkdirSync(dir);
  const git = (...args) => execFileSync('git', [
    '-c', 'user.name=Tester', '-c', 'user.email=test@example.com', ...args,
  ], { cwd: dir, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: temp, GIT_CONFIG_NOSYSTEM: '1' } }).trim();
  return { dir, git, temp };
}

test('directory preview descends through real directories only and bounds the result', async t => {
  const { dir, temp } = fixture(t);
  mkdirSync(join(dir, 'src', 'app'), { recursive: true });
  writeFileSync(join(dir, 'src', 'app', 'index.js'), 'private contents');
  symlinkSync(temp, join(dir, 'loop'));
  mkdirSync(join(dir, 'node_modules'));
  const data = await workspace(dir);
  assert.equal(data.name, 'work dir');
  assert.equal(data.branch, null);
  assert.equal(data.warning, '');
  assert.deepEqual(data.entries, [
    { path: 'src', directory: true }, { path: 'src/app', directory: true },
    { path: 'src/app/index.js', directory: false }, { path: 'loop', directory: false },
  ]);
  for (let i = 0; i < 165; i++) writeFileSync(join(dir, String(i)), '');
  const large = await workspace(dir);
  assert.equal(large.entries.length, 160);
  assert.match(large.warning, /partial directory/);
});

test('workspace Git requires an absolute PATH entry and keeps the file preview without one', async t => {
  const { dir, git, temp } = fixture(t);
  git('init', '-q', '-b', 'chosen');
  writeFileSync(join(dir, 'notes'), '');
  const bin = join(temp, 'bin');
  mkdirSync(bin);
  const command = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  symlinkSync(command, join(bin, 'git'));
  const original = process.env;
  t.after(() => { process.env = original; });
  process.env = { HOME: temp, PATH: '../bin' };
  const files = await workspace(dir);
  assert.equal(files.branch, null);
  assert.equal(files.warning, 'Git information unavailable.');
  assert.deepEqual(files.entries, [{ path: 'notes', directory: false }]);
  delete process.env.PATH;
  assert.equal((await workspace(dir)).branch, null);
  process.env.PATH = ':./tools:' + bin;
  assert.equal((await workspace(dir)).branch, 'chosen');
});

test('unborn branch and nested paths including newlines are scoped to the requested directory', async t => {
  const { dir, git } = fixture(t);
  git('init', '-q', '-b', 'main');
  const sub = join(dir, 'nested');
  mkdirSync(sub);
  writeFileSync(join(dir, 'outside'), '');
  const unusual = "it's a\nfile";
  writeFileSync(join(sub, unusual), 'a');
  const empty = await workspace(sub);
  assert.equal(empty.branch, 'main');
  assert.equal(empty.warning, '');
  assert.deepEqual(empty.commits, []);
  assert.deepEqual(empty.changes, [{ path: unusual, status: '??' }]);
  git('add', 'nested');
  writeFileSync(join(sub, unusual), 'ab');
  const index = readFileSync(join(dir, '.git/index'));
  assert.deepEqual((await workspace(sub)).changes, [{ path: unusual, status: 'AM' }]);
  assert.deepEqual(readFileSync(join(dir, '.git/index')), index);
});

test('history preserves merge edges, branch labels and the current linked checkout', async t => {
  const { dir, temp, git } = fixture(t);
  git('init', '-q', '-b', 'main');
  git('commit', '-q', '--allow-empty', '-m', 'start');
  const base = git('rev-parse', 'HEAD');
  git('switch', '-q', '-c', 'topic');
  git('commit', '-q', '--allow-empty', '-m', '<topic>');
  const tip = git('rev-parse', 'HEAD');
  git('switch', '-q', 'main');
  git('merge', '-q', '--no-ff', '-m', 'join', 'topic');
  const linked = join(temp, 'linked');
  git('worktree', 'add', '-q', linked, 'topic');
  const data = await workspace(dir);
  assert.equal(data.warning, '');
  assert.deepEqual(data.commits.find(row => row.head).parents, [base, tip]);
  assert.equal(data.entries.some(row => row.path === '.git'), false);
  const active = await workspace(linked);
  assert.equal(active.branch, 'topic');
  assert.deepEqual(active.worktrees.filter(row => row.current), [
    { name: 'linked', branch: 'topic', current: true },
  ]);
  const topic = active.commits.find(row => row.head);
  assert.equal(topic.hash, tip);
  assert.equal(topic.subject, '<topic>');
  assert.match(topic.refs, /topic/);
  git('switch', '-q', '--detach', base);
  const detached = await workspace(dir);
  assert.equal(detached.branch, 'detached');
  assert.equal(detached.commits.find(row => row.head).hash, base);
});
