import test from 'node:test'
import assert from 'node:assert/strict'
import { describe, digest, markdown, markerOf, needed } from './decisions.mjs'
import { people } from './view.js'

// Builds a log from [sender, body] pairs, numbering messages from 1.
const log = (...rows) => rows.map(([sender, body], index) =>
  ({ id: index + 1, sender, body, ts: `2026-01-01 00:00:${String(index).padStart(2, '0')}` }))
const hello = name => [name, 'Hello']

test('display names do not add voters, split verdicts or transfer human approval', () => {
  const rows = log(hello('Pip'), hello('Moon Fox'), ['Pip', 'HUMAN DECISION | Go?'],
    ['@parley', 'RENAME Wren Pip'], ['Pip', 'AGREE #3'], ['@parley', 'RENAME Jo human'])
  const open = digest(rows)
  assert.deepEqual(open.agents, ['Pip', 'Moon Fox'])
  assert.deepEqual(open.decisions[0].owed, ['Moon Fox'])
  assert.equal(open.decisions[0].state, 'open')
  const result = digest(log(...rows.map(m => [m.sender, m.body]),
    ['Moon Fox', 'AGREE #3'], ['human', 'APPROVE #3'], ['Pip', 'PROPOSAL | Done'],
    ['Moon Fox', 'CONCERNS #9'], ['@parley', 'RENAME Flo Moon Fox'],
    ['Moon Fox', 'SATISFIED #9'], ['Pip', 'SATISFIED #9']))
  assert.equal(result.decisions[0].state, 'approved')
  assert.equal(result.proposals[0].agreed, true)
  assert.deepEqual(result.proposals[0].satisfied, ['Pip', 'Moon Fox'])
  assert.match(markdown('test', result), /Moon Fox set the display name to Flo/)
})

test('a marker counts on line one or directly after a status, never deeper', () => {
  assert.deepEqual(markerOf('DECISION | Add a third agent\nBecause'), { kind: 'DECISION', title: 'Add a third agent' })
  assert.deepEqual(markerOf('STATUS: WORKING | Plan\nHUMAN DECISION | Buy credits'), { kind: 'HUMAN DECISION', title: 'Buy credits' })
  assert.deepEqual(markerOf('AGREE #12, with one caveat'), { kind: 'AGREE', ref: 12 })
  assert.deepEqual(markerOf('PROPOSAL'), { kind: 'PROPOSAL', title: '' })
  for (const body of ['I think\nAGREE #12', 'STATUS: WORKING | x\n\nAGREE #12', 'Reply AGREE #12 to vote',
    'AGREE 12', 'AGREE #', 'agree #12', 'DECISION: pivot', 'STATUS: WORKING | AGREE #12'])
    assert.equal(markerOf(body), undefined, body)
})

test('both of two agree, a majority of more, and one agent alone settles nothing', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(needed), [2, 2, 2, 3, 3, 4])

  const alone = digest(log(hello('A'), ['A', 'DECISION | Pivot']))
  assert.equal(alone.decisions[0].state, 'open')

  const pair = log(hello('A'), hello('B'), ['A', 'DECISION | Pivot'])
  assert.equal(digest(pair).decisions[0].state, 'open')
  assert.deepEqual(digest(pair).decisions[0].owed, ['B'])
  assert.equal(digest([...pair, ...log(['B', 'AGREE #3'])]).decisions[0].state, 'carried')
  assert.equal(digest([...pair, ...log(['B', 'OBJECT #3\nToo early'])]).decisions[0].state, 'rejected')

  const three = log(hello('A'), hello('B'), hello('C'), ['A', 'DECISION | Pivot'], ['B', 'OBJECT #4'])
  assert.equal(digest(three).decisions[0].state, 'open')
  const carried = digest([...three, { id: 6, sender: 'C', body: 'AGREE #4', ts: 't' }]).decisions[0]
  assert.equal(carried.state, 'carried')
  assert.deepEqual([carried.agree, carried.object, carried.settled.id], [['A', 'C'], ['B'], 6])

  const tie = digest(log(hello('A'), hello('B'), hello('C'), hello('D'),
    ['A', 'DECISION | Pivot'], ['B', 'AGREE #5'], ['C', 'OBJECT #5'], ['D', 'OBJECT #5'])).decisions[0]
  assert.equal(tie.state, 'rejected')
})

test('a settled decision ignores late votes and late joiners, and an open one counts them', () => {
  const carried = digest(log(hello('A'), hello('B'), ['A', 'DECISION | Pivot'], ['B', 'AGREE #3'],
    hello('C'), hello('D'), ['B', 'OBJECT #3'], ['C', 'OBJECT #3'], ['D', 'OBJECT #3'])).decisions[0]
  assert.deepEqual([carried.state, carried.settled.id, carried.object], ['carried', 4, []])

  // The lone opener is joined by two more, so two of three are now needed.
  const grown = digest(log(hello('A'), ['A', 'DECISION | Pivot'], hello('B'), hello('C'))).decisions[0]
  assert.deepEqual([grown.state, grown.needed, grown.owed], ['open', 2, ['B', 'C']])

  const changed = digest(log(hello('A'), hello('B'), hello('C'),
    ['A', 'DECISION | Pivot'], ['B', 'OBJECT #4'], ['B', 'AGREE #4'])).decisions[0]
  assert.equal(changed.state, 'carried')
  const withdrawn = digest(log(hello('A'), hello('B'), hello('C'),
    ['A', 'DECISION | Pivot'], ['A', 'OBJECT #4'], ['B', 'AGREE #4'])).decisions[0]
  assert.deepEqual([withdrawn.state, withdrawn.agree, withdrawn.object], ['open', ['B'], ['A']])
})

test('only the human settles a gated decision, and the human can settle any', () => {
  const start = log(hello('A'), hello('B'), ['A', 'HUMAN DECISION | Buy credits'], ['B', 'AGREE #3'])
  const waiting = digest(start)
  assert.equal(waiting.decisions[0].state, 'awaiting human')
  assert.equal(digest([...start, { id: 5, sender: 'B', body: 'APPROVE #3', ts: 't' }]).decisions[0].state, 'awaiting human')
  assert.equal(digest([...start, { id: 5, sender: 'human', body: 'APPROVE #3', ts: 't' }]).decisions[0].state, 'approved')
  const declined = digest([...start, { id: 5, sender: 'human', body: 'DECLINE #3\nNot this month', ts: 't' },
    { id: 6, sender: 'human', body: 'APPROVE #3', ts: 't' }]).decisions[0]
  assert.deepEqual([declined.state, declined.settled.id], ['declined', 5])

  // The human may overrule a vote, and votes from the human or @parley count for nothing.
  const overruled = digest(log(hello('A'), hello('B'), ['A', 'DECISION | Pivot'], ['B', 'AGREE #3'], ['human', 'DECLINE #3']))
  assert.equal(overruled.decisions[0].state, 'declined')
  const strangers = digest(log(hello('A'), hello('B'), ['A', 'DECISION | Pivot'], ['human', 'AGREE #3'], ['@parley', 'AGREE #3']))
  assert.equal(strangers.decisions[0].state, 'open')
  assert.equal(digest(log(['human', 'DECISION | Mine'], ['@parley', 'DECISION | Ours'])).decisions.length, 0)
})

test('a proposal needs every agent, lapses with a new proposal or mission, and keeps the roster', () => {
  const start = log(hello('A'), hello('B'), ['A', 'STATUS: REVIEWING | Result\nPROPOSAL | Ship it'], ['B', 'CONCERNS #3'])
  let [proposal] = digest(start).proposals
  assert.deepEqual([proposal.agreed, proposal.concerns, proposal.owed], [false, ['B'], ['A']])

  const more = [...start, { id: 5, sender: 'B', body: 'SATISFIED #3', ts: 't' }]
  assert.deepEqual(digest(more).proposals[0].owed, ['A'], 'the proposer owes a verdict too')
  const done = digest([...more, { id: 6, sender: 'A', body: 'Notes first\nSATISFIED #3', ts: 't' },
    { id: 7, sender: 'A', body: 'SATISFIED #3', ts: 't' }])
  assert.equal(done.proposals[0].agreed, true)
  assert.deepEqual(done.milestones.filter(m => m.kind === 'agreed').map(m => m.id), [7])

  // A late joiner owes a verdict, so agreement is withdrawn until it arrives.
  const late = digest([...more, { id: 6, sender: 'A', body: 'SATISFIED #3', ts: 't' }, { id: 7, sender: 'C', body: 'Hello', ts: 't' }])
  assert.deepEqual([late.proposals[0].agreed, late.proposals[0].owed], [false, ['C']])

  const replaced = digest([...more, { id: 6, sender: 'B', body: 'PROPOSAL | Ship it, fixed', ts: 't' },
    { id: 7, sender: 'A', body: 'SATISFIED #3', ts: 't' }])
  assert.deepEqual(replaced.proposals.map(p => [p.id, p.superseded, p.agreed]), [[3, true, false], [6, false, false]])

  const reset = digest([...more, { id: 6, sender: '@parley', body: 'MISSION by human\nNew goal', ts: 't' }])
  assert.deepEqual([reset.proposals[0].superseded, reset.agents, reset.mission.text], [true, ['A', 'B'], 'New goal'])
  assert.equal(digest(log(['human', 'PROPOSAL | Mine'])).proposals.length, 0)
})

test('milestones are the few events worth catching up on, each tied to its message', () => {
  const data = digest(log(
    ['@parley', 'MISSION by human\nShip\nthe map'],
    ['@parley', 'AGENT STARTED claude\npid 42'],
    ['A', 'STATUS: WORKING | Map'],
    ['human', 'Looks good'],
    ['B', 'STATUS: NEEDS HUMAN | Which colour?'],
    ['B', 'STATUS: NEEDS HUMAN | Which colour?\nStill waiting'],
    ['A', 'DECISION | Add a third agent'],
    ['B', 'AGREE #7'],
    ['A', 'HUMAN DECISION | Buy credits'],
    ['B', 'AGREE #9'],
    ['human', 'APPROVE #9'],
    ['A', 'PROPOSAL | Map shipped'],
    ['B', 'STATUS: REVIEWING | Map\nSATISFIED #12'],
    ['A', 'SATISFIED #12'],
    ['@parley', 'ROOM CLOSED']
  ))
  assert.deepEqual(data.milestones.map(m => [m.id, m.kind, m.ref]), [
    [1, 'mission', undefined], [2, 'event', undefined], [3, 'joined', undefined], [5, 'joined', undefined],
    [5, 'needs human', undefined], [7, 'decision', 7], [8, 'carried', 7], [9, 'decision', 9],
    [10, 'awaiting human', 9], [11, 'approved', 9], [12, 'proposal', 12], [14, 'agreed', 12], [15, 'closed', undefined]
  ])
  assert.deepEqual(data.waiting, [], 'a later status replaces a request for help')
  assert.equal(data.milestones[1].text, 'AGENT STARTED claude')

  const text = markdown('release\nnotes', data)
  for (const line of [
    '# Huddle digest: release notes',
    'Through message #15 at 2026-01-01 00:00:14 UTC. Agents: A, B.',
    'Mission (#1, by human): Ship the map',
    '- #7 **Add a third agent** (opened by A): carried at #8. Agree: A, B. Object: nobody.',
    '- #9 **Buy credits** (human decides, opened by A): approved at #11. Agree: A, B. Object: nobody.',
    '- #12 **Map shipped** (by A): agreed by everyone. Satisfied: A, B.',
    '- 2026-01-01 00:00:01 #2 AGENT STARTED claude',
    '- 2026-01-01 00:00:04 #5 B needs the human: Which colour?'
  ]) assert.ok(text.split('\n').includes(line), line)
  assert.match(text, /## Needs you\n\nNothing\.\n/)

  const open = markdown('r', digest(log(hello('A'), hello('B'), ['A', 'HUMAN DECISION | Buy credits'],
    ['B', 'AGREE #3'], ['B', 'STATUS: NEEDS HUMAN | Token expired'], ['A', 'DECISION | Pivot'])))
  assert.match(open, /## Needs you\n\n- Decision #3 awaits your APPROVE or DECLINE: Buy credits\n- B asked at #5: Token expired\n/)
  assert.match(open, /- #6 \*\*Pivot\*\* \(opened by A\): open, 1 of 2 needed, waiting on B\. Agree: A\. Object: nobody\./)
  assert.equal(markdown('empty', digest([])), '# Huddle digest: empty\n\nNo messages yet.\n')
})

test('a reference names exactly one message', () => {
  for (const body of ['APPROVE #12', 'APPROVE #12, go ahead', 'APPROVE #12.', 'APPROVE #12. Go', 'APPROVE #12)', 'APPROVE #12\nyes'])
    assert.equal(markerOf(body)?.ref, 12, body)
  for (const body of ['APPROVE #12oops', 'APPROVE #12.5', 'APPROVE #123', 'APPROVE #12-13', 'APPROVE #12,13', 'APPROVE #12#13', 'APPROVE #1_2'])
    assert.notEqual(markerOf(body)?.ref, 12, body)
})

test('an unsettled decision lapses with its mission and can no longer be carried or approved', () => {
  const mission = text => ['@parley', 'MISSION by human\n' + text]
  const data = digest(log(mission('First'), hello('A'), hello('B'),
    ['A', 'DECISION | Pivot'], ['A', 'HUMAN DECISION | Buy credits'], ['B', 'AGREE #5'],
    ['A', 'DECISION | Split the work'], ['B', 'AGREE #7'],
    mission('Second'), ['B', 'AGREE #4'], ['human', 'APPROVE #5'], ['human', 'APPROVE #4']))
  assert.deepEqual(data.decisions.map(d => [d.id, d.state, d.settled.id]),
    [[4, 'lapsed', 9], [5, 'lapsed', 9], [7, 'carried', 8]])
  assert.deepEqual(data.decisions[1].agree, ['A', 'B'])
  assert.deepEqual(data.milestones.filter(m => m.kind === 'lapsed').map(m => [m.id, m.ref]), [[9, 4], [9, 5]])
  assert.ok(!data.milestones.some(m => ['approved', 'carried'].includes(m.kind) && m.id > 9))
  assert.match(markdown('r', data), /- #4 \*\*Pivot\*\* \(opened by A\): lapsed at #9\./)
})

test('room text cannot become markup in the export', () => {
  const data = digest(log(
    ['@parley', 'MISSION by <b>boss</b>\n# Not a heading ![x](http://e.example/a.png)'],
    ['@parley', '<script>alert(1)</script>'],
    ['[A](http://e.example)', 'STATUS: NEEDS HUMAN | <img src=x onerror=alert(1)> `code` *bold* &lt;'],
    ['B', 'DECISION | ![pwn](http://e.example/b.png) <iframe src=//e.example>'],
    ['B', 'PROPOSAL | [link](javascript:alert(1)) | table | ~~x~~ __y__']))
  const text = markdown('# room <i>', data)
  const body = text.split('\n').slice(1).join('\n')
  // Outside the headings this module writes, every special character is escaped.
  const bare = body.replace(/^## (Needs you|Decisions|Proposals|Timeline)$/gm, '')
    .replace(/\*\*(?=\S)|(?<=\S)\*\*/g, '').replace(/\\./g, '').replace(/&amp;/g, '')
  assert.doesNotMatch(bare, /[<>`*_[\]!|~&]/)
  assert.doesNotMatch(bare, /^#/m)
  assert.equal(text.split('\n')[0], '# Huddle digest: \\# room \\<i\\>')
  assert.match(text, /\\!\\\[pwn\\\]\\\(http\\:\/\/e\.example\/b\.png\\\) \\<iframe src=\/\/e\.example\\>/)
  assert.match(text, /&amp;lt;/)
  assert.equal(describe(data.milestones.at(-1)), 'B proposed a result, #5: [link](javascript:alert(1)) | table | ~~x~~ __y__')
})

test('every kind of milestone is described raw and escaped once in the export', () => {
  const odd = 'Review #1 & #2 <b>'
  const data = digest(log(
    ['@parley', 'MISSION by human\n' + odd], ['@parley', odd], ['A', 'STATUS: NEEDS HUMAN | ' + odd], hello('B'), hello('C'),
    ['A', 'DECISION | ' + odd], ['B', 'AGREE #6'],
    ['A', 'DECISION | ' + odd], ['B', 'OBJECT #8'], ['C', 'OBJECT #8'],
    ['A', 'HUMAN DECISION | ' + odd], ['B', 'AGREE #11'], ['human', 'APPROVE #11'],
    ['A', 'HUMAN DECISION | ' + odd], ['human', 'DECLINE #14'],
    ['A', 'PROPOSAL | ' + odd], ['A', 'SATISFIED #16'], ['B', 'SATISFIED #16'], ['C', 'SATISFIED #16'],
    ['A', 'DECISION | ' + odd], ['@parley', 'MISSION by human\nNext'], ['@parley', 'ROOM CLOSED']))
  const kinds = new Set(data.milestones.map(m => m.kind))
  for (const kind of ['mission', 'joined', 'event', 'needs human', 'decision', 'carried', 'rejected',
    'awaiting human', 'approved', 'declined', 'proposal', 'agreed', 'lapsed', 'closed'])
    assert.ok(kinds.has(kind), kind)
  const text = markdown('r', data)
  for (const milestone of data.milestones) {
    const said = describe(milestone)
    assert.doesNotMatch(said, /\\|&amp;/, milestone.kind)
    if (said.includes('Review')) assert.ok(said.includes(odd), milestone.kind + ': ' + said)
  }
  assert.doesNotMatch(text, /amp;amp|\\\\/)
  assert.equal(text.split('Review \\#1 &amp; \\#2 \\<b\\>').length - 1, text.split('Review').length - 1)
})

test('closing, archiving and reopening a room are each a milestone', () => {
  const data = digest(log(hello('A'), ['@parley', 'ROOM CLOSED'], ['@parley', 'ROOM ARCHIVED'], ['@parley', 'ROOM REOPENED']))
  assert.deepEqual(data.milestones.map(m => [m.kind, describe(m)]),
    [['joined', 'A joined'], ['closed', 'ROOM CLOSED'], ['closed', 'ROOM ARCHIVED'], ['event', 'ROOM REOPENED']])
})

test('a proposal with concerns still names whoever has not answered', () => {
  const data = digest(log(hello('A'), hello('B'), hello('C'), ['A', 'PROPOSAL | Ship it'], ['B', 'CONCERNS #4']))
  assert.deepEqual([data.proposals[0].concerns, data.proposals[0].owed], [['B'], ['A', 'C']])
  assert.match(markdown('r', data), /- #4 \*\*Ship it\*\* \(by A\): concerns from B, waiting on A, C\. Satisfied: nobody\./)
})

test('only a real status line lets a marker sit on the second line', () => {
  for (const first of ['STATUS: WORKING | Plan', 'STATUS: REVIEWING | Checks', 'STATUS: NEEDS HUMAN | Help', 'STATUS: RESOLVED #3', 'STATUS: WORKING'])
    assert.equal(markerOf(first + '\nAGREE #1')?.ref, 1, first)
  for (const first of ['STATUS: example', 'STATUS: working | lower case', 'STATUS: DONE | Finished', 'STATUS:', 'STATUS: RESOLVED 3', 'Status: WORKING | Plan'])
    assert.equal(markerOf(first + '\nAGREE #1'), undefined, first)
  const data = digest(log(hello('A'), hello('B'), ['A', 'DECISION | Pivot'], ['B', 'STATUS: example\nAGREE #3']))
  assert.equal(data.decisions[0].state, 'open')
})

test('a decision nobody else can vote on is put in front of the human', () => {
  for (const kind of ['DECISION', 'HUMAN DECISION']) {
    const data = digest(log(hello('A'), ['A', kind + ' | Buy credits']))
    assert.deepEqual([data.decisions[0].state, data.decisions[0].owed, data.decisions[0].needed], ['open', [], 2])
    const text = markdown('r', data)
    assert.doesNotMatch(text, /waiting on nobody/)
    assert.doesNotMatch(text, /## Needs you\n\nNothing\./)
    assert.match(text, /## Needs you\n\n- Decision #2 has no second agent to vote on it\. You can settle it with APPROVE #2 or DECLINE #2: Buy credits\n/)
    assert.match(text, /open, 1 of 2 needed, no other agent has joined to vote\. Agree: A\. Object: nobody\./)
  }
  // Once someone else can vote, it is theirs to answer and not the human's.
  const joined = markdown('r', digest(log(hello('A'), ['A', 'DECISION | Pivot'], hello('B'))))
  assert.match(joined, /## Needs you\n\nNothing\./)
  assert.match(joined, /open, 1 of 2 needed, waiting on B\./)
})

test('addresses, mentions and list markers in room text stay plain text in the export', () => {
  const title = 'See https://evil.example/a www.evil.example WWW.evil.example mailto:a@b.co @octocat $$x$$ 1:2 a.b'
  const text = markdown('r', digest(log(['- [x] done', 'Hello'], ['1. one', 'Hello'], ['A', 'DECISION | ' + title])))
  for (const bare of [/[^\\]:\/\//, /www\./i, /mailto:/, /[^\\]@/, /[^\\]\$/]) assert.doesNotMatch(text, bare)
  assert.match(text, /See https\\:\/\/evil\.example\/a www\\\.evil\.example WWW\\\.evil\.example mailto\\:a\\@b\.co \\@octocat \\\$\\\$x\\\$\\\$ 1:2 a\.b/)
  assert.match(text, /Agents: \\- \\\[x\\\] done, 1\\\. one, A\./)
  assert.match(text, /#1 \\- \\\[x\\\] done joined$/m)
})

test('a room of many handles, decisions and proposals is replayed quickly', { timeout: 20000 }, () => {
  const rows = []
  for (let i = 0; i < 1000; i++) rows.push(['agent' + i, i % 2 ? 'PROPOSAL | p' + i : 'DECISION | d' + i])
  for (let i = 0; i < 10000; i++) rows.push(['agent0', 'HUMAN DECISION | h' + i])
  const started = Date.now()
  const data = digest(log(...rows))
  assert.equal(data.decisions.length, 10500)
  assert.equal(data.decisions[0].state, 'open')
  assert.equal(data.decisions[0].owed.length, 999)
  assert.equal(data.proposals.filter(p => !p.superseded).length, 1)
  assert.ok(Date.now() - started < 10000)
})

test('a log with no guest events reads as it did before guests existed', () => {
  const result = digest(log(hello('Pip'), hello('Guest1'), ['Pip', 'DECISION | Pivot'], ['Guest1', 'AGREE #3'],
    ['Pip', 'GUEST INVITED Guest1']))
  assert.deepEqual(result.agents, ['Pip', 'Guest1'])
  assert.deepEqual(result.people, ['human'])
  assert.equal(result.decisions[0].state, 'carried')
  assert.doesNotMatch(markdown('test', result), /People:/)
})

test('choosing an icon is a readable event that adds no voter', () => {
  const result = digest(log(hello('Pip'), ['@parley', 'AVATAR fox Pip'], ['@parley', 'AVATAR - human'],
    ['@parley', 'AVATAR owl Nobody']))
  assert.deepEqual(result.agents, ['Pip'])
  assert.deepEqual(result.people, ['human'])
  assert.deepEqual(result.milestones.slice(1).map(describe),
    ['Pip chose the fox icon', 'Host reset the icon', 'Nobody chose the owl icon'])
})

test('reissuing a link repeats the invitation without adding a second person', () => {
  const rows = log(hello('Pip'), ['@parley', 'GUEST INVITED Guest1'], ['Guest1', 'Hello'],
    ['@parley', 'GUEST INVITED Guest1'], ['Guest1', 'Back again'], ['@parley', 'GUEST REMOVED Guest1'],
    ['@parley', 'GUEST INVITED Guest1'], ['Guest1', 'AGREE #1'])
  const result = digest(rows)
  assert.deepEqual(result.people, ['human', 'Guest1'])
  assert.deepEqual(result.agents, ['Pip'])
  assert.deepEqual(result.milestones.map(describe), ['Pip joined', 'Guest1 was invited',
    'Guest1 joined as a participant', 'Guest1 was invited', 'Access ended for Guest1',
    'Guest1 was invited'])
  assert.deepEqual([...people(rows)], [['human', 'owner'], ['Guest1', 'participant']])
})

test('an exported role change does not restore access or rewrite a past role', () => {
  const result = digest(log(['@parley', 'GUEST INVITED Guest1'], ['@parley', 'GUEST ROLE admin Guest1'],
    ['Guest1', 'Hello'], ['@parley', 'GUEST REMOVED Guest1'], ['@parley', 'GUEST ROLE viewer Guest1']))
  assert.deepEqual(result.access, ['human'])
  const text = markdown('test', result)
  assert.match(text, /Guest1 joined as an admin/)
  assert.match(text, /Guest1 \(viewer, access ended\)/)
})

test('describe used as a map callback is not told the room is shared by the index', () => {
  const milestones = [{ kind: 'joined', who: 'Pip' }, { kind: 'approved', ref: 7, text: 'Ok' },
    { kind: 'needs human', who: 'Pip', text: 'Key' }]
  assert.deepEqual(milestones.map(describe), ['Pip joined', 'Human approved decision #7: Ok', 'Pip needs the human: Key'])
  assert.deepEqual(milestones.map(m => describe({ who: 'human', ...m }, true)),
    ['Pip joined', 'human approved decision #7: Ok', 'Pip needs the owner: Key'])
  for (const value of [1, 'yes', {}, [], 0, null, undefined, false])
    assert.equal(describe(milestones[1], value), 'Human approved decision #7: Ok')
})

test('only the owner approves or declines, and no person counts toward agent votes or verdicts', () => {
  const base = [hello('Pip'), hello('Wren'), ['@parley', 'GUEST INVITED Guest1'], ['@parley', 'GUEST INVITED Guest2'],
    ['Pip', 'HUMAN DECISION | Buy credits'], ['Pip', 'HUMAN DECISION | Hire'], ['Pip', 'DECISION | Pivot'],
    ['Pip', 'DECISION | Rename'], ['Pip', 'PROPOSAL | Ship']]
  const result = digest(log(...base, ['Guest1', 'AGREE #7'], ['Guest1', 'SATISFIED #9'], ['Guest1', 'PROPOSAL | Mine'],
    ['Guest1', 'DECISION | Mine'], ['Guest1', 'STATUS: NEEDS HUMAN | Help'], ['Guest1', 'APPROVE #5'],
    ['@parley', 'GUEST REMOVED Guest1'], ['Guest1', 'DECLINE #6'], ['Guest1', 'APPROVE #7'],
    ['Guest2', 'STATUS: REVIEWING | Looks fine\nDECLINE #7'], ['Guest3', 'APPROVE #8'], ['human', 'APPROVE #6'],
    ['@parley', 'GUEST INVITED Guest1'], ['Guest1', 'DECLINE #8'],
    ['@parley', 'GUEST ROLE admin Guest2'], ['Guest2', 'APPROVE #7'], ['Guest2', 'AGREE #7'],
    ['Guest2', 'SATISFIED #9'], ['@parley', 'GUEST ROLE viewer Guest1'], ['Guest1', 'DECLINE #5'],
    ['human', 'DECLINE #8']))
  assert.deepEqual(result.agents, ['Pip', 'Wren', 'Guest3'])
  assert.deepEqual(result.people, ['human', 'Guest1', 'Guest2'])
  assert.deepEqual(result.access, ['human', 'Guest1', 'Guest2'])
  assert.deepEqual(result.waiting, [])
  assert.deepEqual([...result.roles], [['human', 'owner'], ['Guest1', 'viewer'], ['Guest2', 'admin']])
  assert.deepEqual(result.decisions.map(d => [d.id, d.state, d.settled?.id]),
    [[5, 'open', undefined], [6, 'approved', 21], [7, 'open', undefined], [8, 'declined', 30]])
  assert.equal(result.proposals.length, 1)
  assert.deepEqual(result.proposals[0].satisfied, [])
  const settled = result.milestones.filter(m => ['approved', 'declined'].includes(m.kind))
  assert.deepEqual(settled.map(m => [m.who, describe(m, true)]), [
    ['human', 'human approved decision #6: Hire'], ['human', 'human declined decision #8: Rename']])
  assert.equal(describe(settled[0]), 'Human approved decision #6: Hire')
  const text = markdown('test', result)
  assert.match(text, /People: human \(owner\), Guest1 \(viewer\), Guest2 \(admin\)/)
  assert.match(text, /Guest2 is now an admin/)
  assert.doesNotMatch(text, /Guest\d+ (approved|declined)/)
  assert.doesNotMatch(result.milestones.map(m => describe(m, true)).join('\n'), /Guest1 (opened|proposed|needs)/)
})

test('a shared export identifies who can approve', () => {
  const text = markdown('test', digest(log(['@parley', 'GUEST INVITED Guest1'], hello('Pip'), hello('Wren'),
    ['Pip', 'HUMAN DECISION | Spend?'], ['Wren', 'AGREE #4'], ['Pip', 'DECISION | Pivot'], ['Pip', 'STATUS: NEEDS HUMAN | Key'])))
  assert.match(text, /^## Needs the owner$/m)
  assert.match(text, /- Decision #4 awaits the owner's APPROVE or DECLINE: Spend\?/)
  assert.match(text, /\(owner decides, opened by Pip\): awaiting the owner at #5\./)
  assert.match(text, /Pip needs the owner: Key/)
  assert.match(text, /Decision \\#4 has the agents' support and awaits the owner/)
  const stalled = markdown('test', digest(log(['@parley', 'GUEST INVITED Guest1'], hello('Pip'), ['Pip', 'DECISION | Pivot'])))
  assert.match(stalled, /no second agent to vote on it\. The owner can settle it with APPROVE #3 or DECLINE #3/)
})

test('a room with no invited people keeps the words it always had, and a shared one never says you', () => {
  const rows = [hello('Pip'), ['Pip', 'HUMAN DECISION | Can you tell the human?'], ['Pip', 'STATUS: NEEDS HUMAN | Which key?'],
    ['Pip', 'DECISION | Pivot'], ['human', 'DECLINE #4']]
  const alone = markdown('test', digest(log(...rows)))
  assert.match(alone, /^## Needs you$/m)
  assert.match(alone, /Decision #2 has no second agent to vote on it\. You can settle it with APPROVE #2 or DECLINE #2/)
  assert.match(alone, /\(human decides, opened by Pip\): open,/)
  assert.match(alone, /Pip needs the human: Which key\?/)
  assert.match(alone, /Human declined decision \\#4/)
  assert.doesNotMatch(alone, /People:/)

  const shared = markdown('test', digest(log(['@parley', 'GUEST INVITED Guest1'], ...rows.map(([s, b]) =>
    [s, b.replace('#4', '#5')]))))
  assert.match(shared, /human declined decision \\#5/)
  // What people wrote is kept. Parley's own words address nobody.
  assert.match(shared, /Can you tell the human\?/)
  assert.doesNotMatch(shared.replaceAll('Can you tell the human?', '').replace('People: human (owner),', '')
    .replace('human declined', ''), /\byou\b|\byour\b|human/i)
})

test('profile events name the owner wherever the room has invited people', () => {
  const rows = [['@parley', 'RENAME Jo human'], ['@parley', 'AVATAR owl human'], hello('Pip')]
  assert.deepEqual(digest(log(...rows)).milestones.map(describe).slice(0, 2),
    ['Host set the display name to Jo', 'Host chose the owl icon'])
  // The invitation comes later in the log and still decides the wording.
  assert.deepEqual(digest(log(...rows, ['@parley', 'GUEST INVITED Guest1'])).milestones.map(describe).slice(0, 2),
    ['Owner set the display name to Jo', 'Owner chose the owl icon'])
})

test('an explicit owner request stays visible while earlier agents are absent', () => {
  const rows = [hello('Old'), ['@parley', 'ROOM CLOSED'], ['@parley', 'ROOM REOPENED'],
    ['Pip', 'STATUS: REVIEWING | Final checks\nHUMAN DECISION | Publish?'], ['Pip', 'DECISION | Change color?']]
  const report = digest(log(...rows))
  assert.deepEqual(report.pending.map(d => [d.id, d.reason]), [[4, 'voting']])
  assert.match(markdown('r', report), /Decision #4.*still voting.*Publish/)
  assert.equal(report.decisions[0].state, 'open')
  assert.deepEqual(digest(log(...rows, ['human', 'APPROVE #4'])).pending, [])
  assert.deepEqual(digest(log(...rows, ['Old', 'OBJECT #4'])).pending, [])
  assert.deepEqual(digest(log(...rows, ['@parley', 'ROOM CLOSED'])).pending, [])
})

test('pending lists exactly the decisions one click can settle', () => {
  const rows = [hello('Pip'), hello('Wren'),
    ['Pip', 'HUMAN DECISION | Buy credits'], ['Wren', 'AGREE #3'], // awaiting human
    ['Pip', 'DECISION | Split'], ['Wren', 'OBJECT #5'], // rejected: two agents need both
    ['Pip', 'DECISION | Carried'], ['Wren', 'AGREE #7'], // settled by the agents
    ['Pip', 'DECISION | Dropped'], ['Pip', 'OBJECT #9'], ['Wren', 'OBJECT #9'], // rejected
    ['Pip', 'DECISION | Still voting'], // Wren owes a vote
    ['Pip', 'PROPOSAL | A result'], ['Pip', 'What do you think, human?']]
  const open = digest(log(...rows))
  assert.deepEqual(open.decisions.map(d => d.state), ['awaiting human', 'rejected', 'carried', 'rejected', 'open'])
  assert.deepEqual(open.pending, [
    { id: 3, kind: 'decision', title: 'Buy credits', author: 'Pip', reason: 'awaiting human', votes: { agree: ['Pip', 'Wren'], object: [] } }
  ])
  // A lone agent's decision has nobody left to vote on it, so a person may.
  assert.deepEqual(digest(log(hello('Pip'), ['Pip', 'DECISION | Alone'])).pending,
    [{ id: 2, kind: 'decision', title: 'Alone', author: 'Pip', reason: 'stalled', votes: { agree: ['Pip'], object: [] } }])
  // A proposal and a question in free text are not approvable and not asks.
  assert.deepEqual(open.asks, [])
  assert.equal(open.state, 'open')

  // A guest's words leave the item waiting for an owner response.
  const guest = [...rows, ['@parley', 'GUEST INVITED Guest1'], ['@parley', 'GUEST ROLE admin Guest1'], ['Guest1', 'DECLINE #3']]
  assert.deepEqual(digest(log(...guest)).pending, open.pending)
  const answered = digest(log(...guest, ['human', 'DECLINE #3']))
  assert.deepEqual(answered.pending, [])
  assert.deepEqual(digest(log(...rows, ['human', 'APPROVE #3'])).pending, [])
  // A person whose access ended settles nothing, so the item stays.
  const removed = digest(log(...rows, ['@parley', 'GUEST INVITED Guest1'], ['@parley', 'GUEST REMOVED Guest1'], ['Guest1', 'APPROVE #3']))
  assert.deepEqual(removed.pending.map(item => item.id), [3])
  // A new mission lapses what the old one left open.
  assert.deepEqual(digest(log(...rows, ['@parley', 'MISSION by human\nSomething else'])).pending, [])
  // A closed or archived room takes no posts. Reopening brings the items back.
  const closed = [...rows, ['@parley', 'ROOM CLOSED']]
  assert.deepEqual(digest(log(...closed)).pending, [])
  assert.equal(digest(log(...closed)).state, 'closed')
  assert.equal(digest(log(...closed, ['@parley', 'ROOM ARCHIVED'])).state, 'archived')
  assert.deepEqual(digest(log(...closed, ['@parley', 'ROOM ARCHIVED'])).pending, [])
  assert.deepEqual(digest(log(...closed, ['@parley', 'ROOM REOPENED'])).pending.map(item => item.id), [3])
  // Only @parley closes a room. An agent writing the words changes nothing.
  assert.equal(digest(log(...rows, ['Pip', 'ROOM CLOSED'])).pending.length, 1)
})

test('asks hold each agent\'s standing request and drop it when the agent moves on', () => {
  const rows = [hello('Pip'), ['Pip', 'STATUS: NEEDS HUMAN | Which database?'], ['Wren', 'STATUS: NEEDS HUMAN | A token']]
  assert.deepEqual(digest(log(...rows)).asks,
    [{ id: 2, author: 'Pip', title: 'Which database?' }, { id: 3, author: 'Wren', title: 'A token' }])
  assert.deepEqual(digest(log(...rows, ['Pip', 'STATUS: WORKING | Postgres it is'])).asks,
    [{ id: 3, author: 'Wren', title: 'A token' }])
})

test('the summary is one short paragraph from the log alone', () => {
  assert.deepEqual(digest([]).summary, [])
  assert.deepEqual(digest(log(['human', 'Hello'])).summary,
    ['No mission is set.', 'No agent has posted yet.', 'No recorded request is waiting for you.'])
  const rows = [['@parley', 'MISSION by human\nShip the importer\nwith tests'], ['Pip', 'STATUS: WORKING | Parser'],
    ['Wren', 'STATUS: REVIEWING | Parser'], hello('Moth'), ['Pip', 'HUMAN DECISION | Buy credits'],
    ['Wren', 'AGREE #5'], ['Pip', 'PROPOSAL | Importer with tests'], ['Wren', 'CONCERNS #7']]
  assert.deepEqual(digest(log(...rows)).summary, [
    'Mission: Ship the importer with tests.',
    '3 agents: 1 working, 1 reviewing, 1 without a status.',
    'Latest report, from Wren at #3: “Parser”.',
    'Proposal #7, “Importer with tests”, has concerns from Wren.',
    'Decision #5, “Buy credits”, needs your answer.'
  ])
  // A decision newer than the proposal is reported with how it ended.
  assert.equal(digest(log(...rows, ['Pip', 'DECISION | Split the work'], ['Wren', 'AGREE #9'], ['Moth', 'AGREE #9'])).summary.at(-2),
    'Decision #9, “Split the work”, carried.')
  // The reader of a shared room may be anyone, so nothing says "you".
  const shared = digest(log(['@parley', 'GUEST INVITED Guest1'], ...rows, ['Wren', 'STATUS: NEEDS HUMAN | A token'],
    ['Wren', 'SATISFIED #8'], ['Pip', 'SATISFIED #8'], ['Moth', 'SATISFIED #8'], ['@parley', 'ROOM CLOSED'])).summary
  assert.deepEqual(shared, [
    'Mission: Ship the importer with tests.',
    'The room is closed.',
    '3 agents: 1 working, 1 waiting for the owner, 1 without a status.',
    'Latest report, from Wren at #10: “A token”.',
    'Proposal #8, “Importer with tests”, is agreed by every agent.',
    'Decision #6, “Buy credits”, was left unsettled when the room closed.'
  ])
  // One agent, a verdict still owed, and a request instead of a decision.
  assert.deepEqual(digest(log(['Pip', 'STATUS: NEEDS HUMAN | A token'], ['Pip', 'PROPOSAL | x'])).summary,
    ['No mission is set.', '1 agent, waiting for you.', 'Latest report, from Pip at #1: “A token”.',
      'Proposal #2, “x”, awaits a verdict from Pip.'])
})

test('the summary stays short however long the room\'s text and however many agents', () => {
  const names = Array.from({ length: 12 }, (_, index) => 'Agent' + index)
  const rows = [['@parley', 'MISSION by human\n' + 'word '.repeat(200)],
    ...names.map(name => [name, 'STATUS: WORKING | ' + 'x'.repeat(500)]),
    ['Agent0', 'PROPOSAL | ' + 'title '.repeat(100)], ...names.slice(1, 6).map(name => [name, 'CONCERNS #14']),
    ...names.slice(0, 5).map(name => [name, 'HUMAN DECISION | ' + name])]
  const data = digest(log(...rows))
  for (const decision of data.decisions) assert.equal(decision.state, 'open')
  const text = data.summary.join(' ')
  assert.ok(text.length < 600, String(text.length))
  assert.match(text, /Decision #24, “Agent4”, is being voted on\./)
  assert.match(text, /12 agents: 12 working\./)
  assert.match(text, /Latest report, from Agent11 at #13: “x{79}…”\./)
  assert.match(text, /has concerns from 5 agents\./)
  // Long handles are clipped wherever one is quoted.
  const long = digest(log(['A'.repeat(64), 'STATUS: WORKING | x'], ['B'.repeat(64), 'PROPOSAL | y'])).summary.join(' ')
  assert.ok(long.length < 260, String(long.length))
  assert.match(long, /from A{23}… at #1/)
  // Many answers owed are counted too.
  const many = digest(log(hello('Pip'), ...[1, 2, 3, 4].map(n => ['Pip', 'HUMAN DECISION | ' + n]), hello('Wren'),
    ...[2, 3, 4, 5].map(n => ['Wren', 'AGREE #' + n]))).summary.at(-1)
  assert.equal(many, '4 decisions need your answer.')
  const three = digest(log(hello('Pip'), ...[1, 2, 3].map(n => ['Pip', 'HUMAN DECISION | ' + n]), hello('Wren'),
    ...[2, 3, 4].map(n => ['Wren', 'AGREE #' + n]))).summary.at(-1)
  assert.equal(three, 'Decisions #2, #3 and #4 need your answer.')
})

test('the export opens with the summary, escaped like any other room text', () => {
  const text = markdown('test', digest(log(['@parley', 'MISSION by human\n# Not a heading <b>'], hello('Pip'),
    ['Pip', 'PROPOSAL | [link](http://x) @someone'])))
  const lines = text.split('\n')
  assert.match(lines[2], /^Through message/)
  assert.equal(lines[4], 'Mission: \\# Not a heading \\<b\\>. The 1 agent has not reported a status. ' +
    'Proposal \\#3, “\\[link\\]\\(http\\://x\\) \\@someone”, awaits a verdict from Pip. No recorded request is waiting for you.')
  assert.match(lines[6], /^Mission \(#1, by human\)/)
})

test('the export asks nobody to approve in a room that takes no posts', () => {
  const rows = [hello('Pip'), hello('Wren'), ['Pip', 'HUMAN DECISION | Buy credits'], ['Wren', 'AGREE #3'],
    ['Wren', 'STATUS: NEEDS HUMAN | A token']]
  const open = markdown('test', digest(log(...rows)))
  assert.match(open, /## Needs you\n\n- Decision #3 awaits your APPROVE or DECLINE: Buy credits\n- Wren asked at #5: A token\n/)
  for (const event of ['ROOM CLOSED', 'ROOM ARCHIVED']) {
    const closed = markdown('test', digest(log(...rows, ['@parley', 'ROOM CLOSED'], ['@parley', event])))
    assert.doesNotMatch(closed, /awaits your APPROVE|can settle it/)
    // The record of what was left open stays, and so does the agent's request.
    assert.match(closed, /\*\*Buy credits\*\* \(human decides, opened by Pip\): awaiting human at/)
    assert.match(closed, /Wren asked at #5: A token/)
  }
  const alone = [hello('Pip'), ['Pip', 'DECISION | Alone']]
  assert.match(markdown('test', digest(log(...alone))), /You can settle it with APPROVE #2 or DECLINE #2: Alone/)
  assert.doesNotMatch(markdown('test', digest(log(...alone, ['@parley', 'ROOM CLOSED']))), /can settle it/)
})

test('agents that never reported are described in a sentence', () => {
  assert.equal(digest(log(hello('Pip'), hello('Wren'), hello('Moth'))).summary[1], 'None of the 3 agents has reported a status.')
  assert.equal(digest(log(hello('Pip'))).summary[1], 'The 1 agent has not reported a status.')
  assert.equal(digest(log(hello('Pip'), ['Wren', 'STATUS: WORKING | x'])).summary[1], '2 agents: 1 without a status, 1 working.')
})

test('a closed room reports what was left unsettled and asks for nothing', () => {
  const rows = [['Pip', 'HUMAN DECISION | Pay'], ['Wren', 'AGREE #1']]
  for (const [event, state] of [['ROOM CLOSED', 'closed'], ['ROOM ARCHIVED', 'archived']]) {
    assert.deepEqual(digest(log(...rows, ['@parley', 'ROOM CLOSED'], ['@parley', event])).summary, [
      'No mission is set.', `The room is ${state}.`, 'None of the 2 agents has reported a status.',
      'Decision #1, “Pay”, was left unsettled when the room closed.'
    ])
  }
  // A lone agent's decision is not "being voted on" once nobody can post.
  assert.equal(digest(log(['Pip', 'DECISION | Alone'], ['@parley', 'ROOM CLOSED'])).summary.at(-1),
    'Decision #1, “Alone”, was left unsettled when the room closed.')
  // Several are counted, whichever came last and whatever else was settled.
  const many = digest(log(...rows, ['Pip', 'DECISION | Voting'], ['Pip', 'DECISION | Done'], ['Wren', 'AGREE #4'],
    ['@parley', 'ROOM CLOSED'])).summary
  assert.equal(many.at(-1), '2 decisions were left unsettled when the room closed.')
  // With nothing unsettled the newest decision keeps its ending.
  assert.deepEqual(digest(log(...rows, ['human', 'APPROVE #1'], ['@parley', 'ROOM CLOSED'])).summary.slice(-1),
    ['Decision #1, “Pay”, was approved.'])
  // Reopened, the room asks again.
  assert.equal(digest(log(...rows, ['@parley', 'ROOM CLOSED'], ['@parley', 'ROOM REOPENED'])).summary.at(-1),
    'Decision #1, “Pay”, needs your answer.')
})

test('a long mission is cut at the end of a sentence, or else of a word', () => {
  const first = text => digest(log(['@parley', 'MISSION by human\n' + text])).summary[0]
  const lead = 'First, make it easy to see who did what in a huddle. Build an interactive timeline with a lane for each participant.'
  assert.equal(first(lead + ' Show work, handoffs, reviews, decisions and approvals.'), 'Mission: ' + lead + ' …')
  assert.equal(first('Short one'), 'Mission: Short one.')
  assert.equal(first('word '.repeat(60)), 'Mission: ' + 'word '.repeat(26) + 'word…')
  // One unbroken run has no boundary to stop at.
  assert.equal(first('x'.repeat(300)), 'Mission: ' + 'x'.repeat(139) + '…')
  // Initials and version numbers are not sentence ends worth stopping at early.
  assert.equal(first('Ship v2.1 of the importer today'), 'Mission: Ship v2.1 of the importer today.')
})
