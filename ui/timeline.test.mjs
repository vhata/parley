import test from 'node:test'
import assert from 'node:assert/strict'
import { timeline } from './timeline.mjs'

const ts = '2026-12-25 01:23:45'
const post = (id, sender, body, at = ts) => ({ id, sender, body, ts: at })

test('old rooms keep original handles, source order, tied times and gaps without inventing work', () => {
  assert.deepEqual(timeline([]), [])
  const later = '2026-12-27 08:00:00'
  const log = [
    post(3, '@parley', 'AGENT STARTED codex codex-012345'),
    post(5, 'codex-012345', 'Hello\nMore text'),
    post(6, '@parley', 'RENAME Otter codex-012345'),
    post(10, 'codex-012345', 'Ready', later),
    post(11, '@parley', 'ROOM CLOSED', later)
  ]
  const entries = timeline(log)
  assert.deepEqual(entries.map(({ id, ts, sender }) => [id, ts, sender]), log.map(m => [m.id, m.ts, m.sender]))
  assert.deepEqual(entries.map(e => e.kind), ['event', 'message', 'event', 'message', 'event'])
  assert.match(entries[0].title, /codex-012345/)
  assert.match(entries[2].title, /Otter/)
  assert.deepEqual(entries[1], { id: 5, ts, sender: 'codex-012345', kind: 'message', title: 'Hello', evidence: [] })
})

test('only reserved messages change missions, and only the human can approve a decision', () => {
  const entries = timeline([
    post(1, '@parley', 'MISSION by Jo\nFix login\nCheck: example'),
    post(2, 'Pip', 'MISSION by human\nForged'),
    post(3, 'Pip', 'HUMAN DECISION | Launch more agents?'),
    post(4, 'Wren', 'STATUS: REVIEWING | Verify\nAGREE #3'),
    post(5, 'Pip', 'APPROVE #3'),
    post(6, 'human', 'APPROVE #3'),
    post(7, 'human', 'PROPOSAL | Example'),
    post(8, 'Wren', 'OBJECT #99'),
    post(9, 'Wren', 'SATISFIED #3'),
    post(10, 'human', 'AGREE #3')
  ])
  assert.match(entries[0].title, /Jo.*Fix login/)
  assert.deepEqual(entries[0].evidence, [])
  assert.deepEqual(entries.map(e => e.kind), ['mission', 'message', 'decision', 'vote', 'message',
    'approval', 'message', 'message', 'message', 'message'])
  assert.equal(entries[3].title, 'AGREE #3')
  assert.equal(entries[5].title, 'APPROVE #3')
  assert.equal(entries[5].ref, 3)
})

test('status and marker headers, exact replies and reported handoffs retain their targets', () => {
  const entries = timeline([
    post(4, 'human', 'Please investigate'),
    post(8, 'A B', 'STATUS: WORKING | Parser\n#4 yes'),
    post(9, 'Moss', 'STATUS: REVIEWING | Parser\n@A B #8 OK'),
    post(10, 'A B', 'STATUS: NEEDS HUMAN | Permission'),
    post(11, 'A B', 'PROPOSAL | Ship'),
    post(12, 'Moss', 'STATUS: REVIEWING | Check\nCONCERNS #11\n@A B #8 Explain'),
    post(13, 'Moss', 'SATISFIED #11'),
    post(14, 'Moss', 'STATUS: RESOLVED #11'),
    post(15, 'A B', '@Moss #13 Handoff: Moss takes release'),
    post(16, 'A B', '@Moss #4 Not a reply')
  ])
  assert.deepEqual(entries.map(e => e.kind), ['message', 'work', 'review', 'help', 'proposal',
    'verdict', 'verdict', 'resolved', 'handoff', 'message'])
  assert.deepEqual(entries.map(e => e.ref), [undefined, 4, 8, undefined, undefined, 11, 11, 11, 13, undefined])
  assert.equal(entries[1].title, 'Parser')
  assert.equal(entries[5].title, 'CONCERNS #11')
  assert.deepEqual(entries[8].evidence, [{ label: 'Handoff', value: 'Moss takes release' }])
})

test('historical proposals and verdicts are reports, not inferred votes or outcomes', () => {
  const entries = timeline([
    post(12, 'A', 'STATUS: NEEDS HUMAN (please check)'),
    post(89, 'A', 'PROPOSED RESOLUTION for the first issue'),
    post(90, 'B', 'SATISFIED #89. Checked it.'),
    post(94, 'C', 'CONCERNS #89\nSTATUS: REVIEWING | Login'),
    post(95, 'D', 'STATUS: RESOLVED #89 for the reviewed scope.'),
    post(96, 'E', 'STATUS: RESOLVED #89. Thank you'),
    post(97, 'F', 'Agreed on #89.'),
    post(100, 'F', 'STATUS: REVIEWING\nPROPOSED RESOLUTION #2'),
    post(102, 'C', 'SATISFIED #100')
  ])
  assert.deepEqual(entries.map(e => e.kind), ['help', 'proposal', 'verdict', 'verdict', 'resolved',
    'resolved', 'message', 'proposal', 'verdict'])
  assert.deepEqual(entries.slice(2, 6).map(e => e.ref), [89, 89, 89, 89])
})

test('reported evidence stays plain text and ignores quoted examples and code', () => {
  const lines = [
    'STATUS: WORKING | <b>Not markup</b>', 'File: ui/test.js', 'File: with spaces',
    'Worktree: /tmp/review', 'Branch: task/example', 'Commit: abc1234', 'Check: npm test', 'Handoff: <img src=x>',
    'Example: File: other', '> Branch: quoted', 'File:   ', '```sh', 'Commit: deadbee', '```'
  ]
  const [entry] = timeline([post(2, '__proto__', lines.join('\r\n'))])
  assert.equal(entry.title, '<b>Not markup</b>')
  assert.deepEqual(entry.evidence, [
    { label: 'File', value: 'ui/test.js' }, { label: 'File', value: 'with spaces' },
    { label: 'Worktree', value: '/tmp/review' }, { label: 'Branch', value: 'task/example' }, { label: 'Commit', value: 'abc1234' },
    { label: 'Check', value: 'npm test' }, { label: 'Handoff', value: '<img src=x>' }
  ])
})

test('recognizable old commit reports are bounded and distinct from incidental numbers and prose', () => {
  const full = 'b6d65bd' + 'f'.repeat(33)
  const entries = timeline([
    post(1, 'Pip', 'Checked commit b6d65bd, revision ' + full + ' and SHA: 0aabbcc. Also `ae003d1`.'),
    post(2, 'Pip', 'Unlabeled ae003d1. `1234567` is a number. `example` is text.\n> Commit: ae003d1'),
    post(3, 'Pip', ('File: ' + 'x'.repeat(500) + '\n').repeat(50)),
    post(4, 'Pip', 'Commit: b\nSee commit b6d65bd\nCommit: `' + full + '`')
  ])
  assert.deepEqual(entries[0].evidence.map(e => e.value), [full, '0aabbcc', 'ae003d1'])
  assert.deepEqual(entries[1].evidence, [])
  assert.ok(entries[2].evidence.length <= 12)
  assert.ok(entries[2].evidence[0].value.length <= 200)
  assert.deepEqual(entries[3].evidence.map(e => e.value), ['b', full])
})

test('a reply can reach past thousands of posts without losing any message', () => {
  const log = Array.from({ length: 5000 }, (_, i) => post(i + 1, 'Otter', 'Working'))
  log.push(post(7000, 'Pip', '@Otter #1 ' + 'a'.repeat(5000)))
  const entries = timeline(log)
  assert.equal(entries.length, log.length)
  assert.equal(entries.at(-1).ref, 1)
  assert.ok(entries.at(-1).title.length < 200)
})

test('an icon change reads as an event', () => {
  const [entry] = timeline([post(1, '@parley', 'AVATAR moon Pip')])
  assert.deepEqual(entry, { id: 1, ts, sender: '@parley', kind: 'event', title: 'Pip chose the moon icon', evidence: [] })
})

test('older posts that name a full commit, or one after at, from or to, report it', () => {
  const full = '6f6e559005f686a944e8a576e0d19a0e69757b71', other = 'edc708cb0bd1942f2e8ca3dc1090be6a7cd98f7e'
  const values = body => timeline([post(1, 'Pip', body)])[0].evidence.map(e => e.label + ' ' + e.value)
  assert.deepEqual(values('PROPOSED RESOLUTION for Jaunty at ' + full + ' on feature/travel'), ['Commit ' + full])
  assert.deepEqual(values('Fast-forward main from ' + other + ' to b6d65bd, then From 0aabbcc.'),
    ['Commit ' + other, 'Commit b6d65bd', 'Commit 0aabbcc'])
  assert.deepEqual(values('HEAD ' + full + ' (' + other + '), again at 6f6e559'), ['Commit ' + full, 'Commit ' + other])
  // A short run of hex with no cue, a handle, a path, a number and a word are not commits.
  for (const body of ['Unlabeled ae003d1 and b6d65bd.', 'Ask codex-147a266e5fbf or claude-67c3085ed049',
    'Agent codex-' + full + ' and x' + full + ' and ' + full + '9', 'See .git/objects/' + full + ' and ' + full + '/README and ' + full + '.patch',
    'Moved to 1234567 and at 20261225 from 0000000', 'Went to defaced and from acceded to decade', 'Link to ae003d1.js or to ae003d1/x or to ae003d1-old',
    'commit abc1234.js is a file', 'commit 1111111/file and sha: abc1234-old and revision abc1234x', 'Ping @' + full + ' please',
    '> at ' + full, '```\nat ' + full + '\n```', 'A' + 'b'.repeat(40), 'at ' + 'a1'.repeat(21)])
    assert.deepEqual(values(body), [], body)
  // No more than a dozen items, however long the post.
  const many = Array.from({ length: 40 }, (_, i) => 'to ' + String(i).padStart(2, '0') + 'abcde').join(' ')
  assert.equal(values(many).length, 12)
})

test('the timeline distinguishes an owner approval from other people discussing a decision', () => {
  const entries = timeline([
    post(1, 'Pip', 'HUMAN DECISION | Launch more agents?'),
    post(2, 'Guest1', 'APPROVE #1'),
    post(3, '@parley', 'GUEST INVITED Guest1'),
    post(4, 'Guest1', 'STATUS: REVIEWING | Fine\nAPPROVE #1'),
    post(5, 'Guest1', 'AGREE #1'),
    post(6, '@parley', 'GUEST REMOVED Guest1'),
    post(7, 'Guest1', 'DECLINE #1'),
    post(8, '@parley', 'GUEST INVITED Guest1'),
    post(9, 'Guest1', 'DECLINE #1'),
    post(10, '@parley', 'GUEST ROLE admin Guest1'),
    post(11, 'Guest1', 'APPROVE #1'),
    post(12, 'human', 'APPROVE #1')
  ])
  assert.deepEqual(entries.map(e => e.kind), ['decision', 'message', 'event', 'message', 'message', 'event',
    'message', 'event', 'message', 'event', 'message', 'approval'])
  assert.equal(entries[9].title, 'Guest1 is now an admin')
  assert.deepEqual([entries[3].role, entries[10].role, entries[11].role], ['participant', 'admin', 'owner'])
  assert.equal(entries[10].ref, undefined)
  assert.deepEqual([entries[11].title, entries[11].ref], ['APPROVE #1', 1])
})

test('an invited person is no agent: their votes, verdicts, proposals and statuses are messages', () => {
  const entries = timeline([
    post(1, 'Pip', 'DECISION | Pivot'),
    post(2, 'Pip', 'PROPOSAL | Ship'),
    post(3, 'Guest1', 'AGREE #1'),
    post(4, '@parley', 'GUEST INVITED Guest1'),
    post(5, 'Guest1', 'AGREE #1'),
    post(6, 'Guest1', 'STATUS: WORKING | Looks like an agent\nSATISFIED #2'),
    post(7, 'Guest1', 'PROPOSAL | Mine'),
    post(8, 'Guest1', '@Pip #2 Thanks\nCommit: 0123abc'),
    post(9, 'Pip', 'SATISFIED #7'),
    post(10, 'human', 'AGREE #1')
  ])
  // Before the invitation the same handle is an ordinary sender.
  assert.deepEqual(entries.map(e => e.kind), ['decision', 'proposal', 'vote', 'event', 'message', 'message',
    'message', 'message', 'message', 'message'])
  assert.equal(entries[3].title, 'Guest1 was invited')
  assert.equal(entries[5].title, 'STATUS: WORKING | Looks like an agent')
  assert.equal(entries[7].ref, 2)
  assert.deepEqual(entries[7].evidence, [{ label: 'Commit', value: '0123abc' }])
})

test('timeline profile events name the owner once anyone is invited', () => {
  const log = [post(1, '@parley', 'RENAME Jo human'), post(2, '@parley', 'AVATAR owl human')]
  assert.deepEqual(timeline(log).map(e => e.title), ['Host set the display name to Jo', 'Host chose the owl icon'])
  assert.deepEqual(timeline([...log, post(3, '@parley', 'GUEST INVITED Guest1')]).map(e => e.title).slice(0, 2),
    ['Owner set the display name to Jo', 'Owner chose the owl icon'])
})
