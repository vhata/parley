import { execFile } from 'node:child_process';
import { accessSync, constants, statSync } from 'node:fs';
import { opendir, realpath } from 'node:fs/promises';
import { basename, delimiter, isAbsolute, join, relative } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const skip = new Set(['.git', 'node_modules', '.venv', '__pycache__', '.cache', '.worktrees']);

// Fill each level before descending so a large subtree cannot hide its siblings.
// Directory entries supply names and types only. Never descend through a symlink.
async function tree(dir, result, warnings) {
  const queue = [{ path: '', depth: 0, children: [] }];
  let count = 0;
  let truncated = false;
  for (const parent of queue) {
    try {
      const stream = await opendir(join(dir, parent.path));
      for await (const entry of stream) {
        if (skip.has(entry.name)) continue;
        if (count === 160) {
          truncated = true;
          break;
        }
        const path = join(parent.path, entry.name);
        parent.children.push({ path, directory: entry.isDirectory(), depth: parent.depth + 1, children: [] });
        count++;
      }
    } catch {
      warnings.add('Some directories could not be read.');
    }
    parent.children.sort((a, b) => b.directory - a.directory || a.path.localeCompare(b.path));
    queue.push(...parent.children.filter(item => item.directory && item.depth < 3));
    if (truncated) {
      warnings.add('Showing a partial directory tree.');
      break;
    }
  }
  function flatten(parent) {
    for (const child of parent.children) {
      result.entries.push({ path: child.path, directory: child.directory });
      flatten(child);
    }
  }
  flatten(queue[0]);
}

// Resolve Git and providers before changing directory. Relative and empty
// PATH entries would otherwise be interpreted inside the watched project.
export function absolutePathEntries() {
  return (process.env.PATH ?? '').split(delimiter).filter(isAbsolute);
}

export function executable(name, dirs) {
  for (const dir of dirs) {
    const file = join(dir, name);
    try {
      // Follow installed symlinks, but skip directories with search permission.
      if (!statSync(file).isFile()) continue;
      accessSync(file, constants.X_OK);
      return file;
    } catch { continue; }
  }
}

function gitAt(cwd) {
  const dirs = absolutePathEntries();
  const command = executable('git', dirs);
  if (!command) return;
  // Repository selection belongs to --dir, even when launched from a Git hook.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
  env.PATH = dirs.join(delimiter);
  Object.assign(env, { LC_ALL: 'C', GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '', GIT_NO_REPLACE_OBJECTS: '1' });
  return async (...args) => {
    const { stdout } = await run(command, [
      '--no-pager', '--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'color.ui=false', ...args,
    ], { cwd, env, timeout: 4000, maxBuffer: 2 ** 21 });
    return stdout;
  };
}

async function history(git, head) {
  async function log(n, ...revisions) {
    const output = await git('log', '--date-order', '-n', String(n), '--no-show-signature', '--no-notes',
      '--decorate=short', '--decorate-refs=refs/heads/*', '--decorate-refs=HEAD',
      '--format=%H%x00%P%x00%s%x00%D', '-z', ...revisions, '--');
    const fields = output.split('\0');
    const commits = [];
    for (let i = 0; i + 3 < fields.length; i += 4) {
      const [hash, parents, subject, refs] = fields.slice(i, i + 4);
      commits.push({ hash, parents: parents ? parents.split(' ') : [], subject, refs, head: hash === head });
    }
    return commits;
  }
  const rows = await log(40, '--branches', ...(head ? [head] : []));
  // A detached checkout or older branch may be outside the recent history window.
  if (head && !rows.some(row => row.head)) rows.push(...await log(1, head));
  return rows;
}

async function repository(dir, result, warnings) {
  const git = gitAt(dir);
  if (!git) {
    warnings.add('Git information unavailable.');
    return;
  }
  let root;
  try {
    root = (await git('rev-parse', '--show-toplevel')).replace(/\n$/, '');
  } catch (error) {
    if (!error.stderr?.includes('not a git repository')) warnings.add('Git information unavailable.');
    return;
  }
  const prefix = relative(root, dir);
  const pathStart = 3 + (prefix ? prefix.length + 1 : 0);
  const listing = await git('worktree', 'list', '--porcelain', '-z');
  let head;
  for (const block of listing.split('\0\0').filter(Boolean)) {
    const fields = block.split('\0');
    const path = fields[0].slice('worktree '.length);
    const current = path === root;
    const branch = fields.find(field => field.startsWith('branch '))?.slice('branch refs/heads/'.length) ?? 'detached';
    result.worktrees.push({ name: basename(path), branch, current });
    if (current) {
      result.branch = branch;
      const oid = fields.find(field => field.startsWith('HEAD '))?.slice(5);
      if (oid && !/^0+$/.test(oid)) head = oid;
    }
  }

  await Promise.all([
    history(git, head).then(rows => { result.commits = rows; })
      .catch(() => warnings.add('Git history unavailable.')),
    git('status', '--porcelain=v1', '-z', '--no-renames', '--ignore-submodules=all', '--untracked-files=all', '--', '.')
      .then(output => {
        for (const row of output.split('\0').filter(Boolean)) {
          if (result.changes.length === 200) {
            warnings.add('Showing the first 200 changes.');
            break;
          }
          result.changes.push({ path: row.slice(pathStart), status: row.slice(0, 2).trim() });
        }
      }).catch(() => warnings.add('Working changes unavailable.')),
  ]);
}

export async function workspace(dir) {
  const result = { name: basename(dir), branch: null, entries: [], changes: [], worktrees: [], commits: [], warning: '' };
  const warnings = new Set();
  try {
    const root = await realpath(dir);
    await Promise.all([
      tree(root, result, warnings),
      repository(root, result, warnings).catch(() => warnings.add('Git information unavailable.')),
    ]);
  } catch {
    warnings.add('Workspace information unavailable.');
  }
  result.warning = [...warnings].join(' ');
  return result;
}
