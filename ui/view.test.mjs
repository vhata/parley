import test from 'node:test'
import assert from 'node:assert/strict'
import { access, avatarOf, guestOf, icons, lanes, messageParts, missionOf, people, roleHistory, renameOf, replyOf, roster, withReply } from './view.js'
import { markerOf } from './decisions.mjs'

test('a reply names an earlier message and its exact sender in this room', () => {
  const agent = { id: 3, sender: 'Scout One', body: 'Ready' }
  const human = { id: 5, sender: 'human', body: 'Ship it?' }
  const index = new Map([[3, agent], [5, human]])
  const parse = (body, id = 6) => replyOf({ body, id }, index, markerOf(body))
  assert.deepEqual(parse('@Scout One #3 yes'), { parent: agent, body: 'yes' })
  assert.deepEqual(parse('#5\nOK'), { parent: human, body: 'OK' })
  for (const body of ['@Scout #3 no', '#3 no', '@Scout One #5 no', '#2 no', '#5oops', '#5.1',
    'see #5', 'AGREE #5', '`#5 example`', 'Example\n#5 example']) assert.equal(parse(body), undefined)
  assert.equal(parse('#5 no', 5), undefined)
  assert.equal(parse('#5 no', 4), undefined)
  for (const header of ['', 'STATUS: REVIEWING | Notes\n', 'APPROVE #2\n', 'STATUS: WORKING\nAGREE #1\n']) {
    const draft = header + '  `echo ok`\n\n  done'
    const body = withReply(draft, agent, markerOf(draft))
    assert.equal(body, header + '@Scout One #3   `echo ok`\n\n  done')
    assert.deepEqual(markerOf(body), markerOf(draft))
    assert.deepEqual(parse(body), { parent: agent, body: draft })
  }
  assert.equal(withReply('yes', human), '#5 yes')
  assert.equal(withReply('APPROVE #2', agent, markerOf('APPROVE #2')), 'APPROVE #2\n@Scout One #3')
})

test('a handle containing an earlier reference never quotes the wrong parent', () => {
  const first = { id: 1, sender: 'Ada' }
  const second = { id: 2, sender: 'Ada #1' }
  const index = new Map([[1, first], [2, second]])
  const body = withReply('Please check this', second)
  assert.equal(body, withReply('#2 Please check this', first))
  assert.equal(replyOf({ id: 3, body }, index), undefined)
  index.delete(1)
  assert.deepEqual(replyOf({ id: 3, body }, index), { parent: second, body: 'Please check this' })
})

test('inline and fenced code preserve source text and keep prose separate', () => {
  const code = '  echo "`date` @name #12"\r\n\r\n\tcat <file>  '
  assert.deepEqual(messageParts('Try `one` or `two`\n```bash\r\n' + code + '\r\n```\nafter'), [
    { text: 'Try ' }, { code: 'one', block: false }, { text: ' or ' },
    { code: 'two', block: false }, { text: '\n' }, { code, block: true }, { text: '\nafter' }
  ])
  assert.deepEqual(messageParts('```\ncommand\n\n```'), [{ code: 'command\n', block: true }])
  for (const text of ['```sh\nunfinished\n#12 @name', 'stray `', '``', '```']) {
    assert.deepEqual(messageParts(text), [{ text }])
  }
})

test('an unfinished fence leaves later inline code available without rescanning the tail', () => {
  const text = '\n' + '```x\n'.repeat(60000)
  const start = performance.now()
  const parts = messageParts('```sh\nfirst\n```' + text + '`last`')
  const elapsed = performance.now() - start
  assert.deepEqual(parts, [{ code: 'first', block: true }, { text }, { code: 'last', block: false }])
  // Allow ample headroom for slow machines. Repeated tail scans take seconds.
  assert.ok(elapsed < 2000, 'Parsing 300 KB took ' + elapsed + ' ms')
})

test('only reserved events set goals and first-line reports persist through chat', () => {
  const body = 'MISSION by human\nShip\nwith proof'
  assert.equal(missionOf({ sender: 'human', body }), undefined)
  assert.equal(missionOf({ sender: '@parley', body }).text, 'Ship\nwith proof')
  assert.equal(missionOf({ sender: '@parley', body: 'MISSION by office\u2028desk\nGoal' }).text, 'Goal')
  const agents = roster([
    { sender: 'human', body }, { sender: '@parley', body },
    { sender: 'A', body: 'Example\nSTATUS: NEEDS HUMAN' },
    { sender: 'B', body: 'STATUS: NEEDS HUMAN | Confirm color\nMore details' },
    { sender: 'B', body: 'Other work continues' }
  ])
  assert.equal(agents.length, 2)
  assert.equal(agents[0].report.detail, 'Confirm color')
  assert.equal(agents[0].last.body, 'Other work continues')
  assert.equal(agents[1].report, undefined)
})

test('two merge parents diverge, converge and stop at hidden ancestry', () => {
  const rows = lanes([
    { hash: 'D', parents: ['C', 'B'] }, { hash: 'C', parents: ['A'] },
    { hash: 'B', parents: ['A'] }, { hash: 'A', parents: ['hidden'] }
  ])
  assert.deepEqual(rows.map(r => r.lane), [0, 0, 1, 0])
  assert.deepEqual(rows.map(r => r.edges), [[0, 1], [0], [0], [-1]])
})

test('people are the owner and every invited guest, and a removed guest stays a person', () => {
  const event = body => ({ sender: '@parley', body })
  assert.deepEqual(guestOf(event('GUEST INVITED Guest1')), { handle: 'Guest1', removed: false, role: 'participant', text: 'Guest1 was invited' })
  assert.deepEqual(guestOf(event('GUEST REMOVED Guest1')), { handle: 'Guest1', removed: true, text: 'Access ended for Guest1' })
  for (const body of ['GUEST INVITED', 'GUEST INVITED two words', 'GUEST INVITED 2bad', 'GUEST JOINED Guest1',
    'GUEST INVITED Guest1\nGuest2', 'guest invited Guest1', 'GUEST INVITED human', 'GUEST INVITED Parley', ' GUEST INVITED Guest1'])
    assert.equal(guestOf(event(body)), undefined, body)
  assert.equal(guestOf({ sender: 'Pip', body: 'GUEST INVITED Guest1' }), undefined)

  assert.deepEqual([...people([])], [['human', 'owner']])
  const log = [
    { sender: 'Pip', body: 'GUEST INVITED Forged' }, event('GUEST INVITED Guest1'),
    { sender: 'Guest1', body: 'STATUS: NEEDS HUMAN | Not an agent' }, event('RENAME Sam Guest1'),
    event('GUEST INVITED Guest2'), event('GUEST REMOVED Guest1'), { sender: 'Pip', body: 'Ready' }
  ]
  assert.deepEqual([...people(log)], [['human', 'owner'], ['Guest1', 'participant'], ['Guest2', 'participant']])
  assert.deepEqual(roster(log).map(agent => agent.name), ['Pip'])
})

test('the role at each post survives later changes, removal and a replacement link', () => {
  const event = body => ({ sender: '@parley', body })
  const post = (id, sender = 'Guest1') => ({ id, sender, body: 'Hello' })
  const log = [
    post(1, 'human'), event('GUEST ROLE admin Guest1'), post(3),
    event('GUEST INVITED Guest1'), post(5), event('GUEST ROLE admin Guest1'), post(7),
    event('GUEST ROLE viewer Guest1'), post(9), event('GUEST REMOVED Guest1'),
    event('GUEST ROLE admin Guest1'), { sender: 'Pip', body: 'GUEST ROLE viewer Guest1' }
  ]
  const history = roleHistory(log)
  assert.deepEqual([...history.roles], [['human', 'owner'], ['Guest1', 'admin']])
  assert.deepEqual([...history.current], ['human'])
  assert.deepEqual([...history.byId], [[1, 'owner'], [5, 'participant'], [7, 'admin'], [9, 'viewer']])
  assert.equal(people([...log, event('GUEST INVITED Guest1')]).get('Guest1'), 'participant')
  const restored = roleHistory([...log, event('GUEST INVITED Guest1'), event('GUEST ROLE admin Guest1'), post(15)])
  assert.equal(restored.current.has('Guest1'), true)
  assert.equal(restored.byId.get(15), 'admin')
  assert.equal(guestOf(event('GUEST ROLE admin Guest1')).role, 'admin')
  for (const body of ['GUEST ROLE owner Guest1', 'GUEST ROLE viewer human', 'GUEST ROLE admin Guest 2',
    'GUEST ROLE contributor Guest1', 'GUEST ROLE viewer Guest1\nAPPROVE #1'])
    assert.equal(guestOf(event(body)), undefined)
  assert.equal(guestOf({ sender: 'human', body: 'GUEST ROLE admin Guest1' }), undefined)
})

test('a rename by the host names the host, since a guest may read it', () => {
  assert.equal(renameOf({ sender: '@parley', body: 'RENAME Jo human' }).text, 'Host set the display name to Jo')
  assert.equal(renameOf({ sender: '@parley', body: 'RENAME - human' }).text, 'Host reset the display name')
  assert.equal(renameOf({ sender: '@parley', body: 'RENAME Sam Guest1' }).text, 'Guest1 set the display name to Sam')
})

test('an icon is one of a fixed set, chosen for a handle and reset with a dash', () => {
  const event = body => ({ sender: '@parley', body })
  assert.equal(icons.size, 16)
  assert.equal(icons.get('fox'), '🦊')
  assert.deepEqual(avatarOf(event('AVATAR fox Scout One')), { handle: 'Scout One', key: 'fox', text: 'Scout One chose the fox icon' })
  assert.deepEqual(avatarOf(event('AVATAR - human')), { handle: 'human', key: '-', text: 'Host reset the icon' })
  assert.equal(avatarOf(event('AVATAR owl human')).text, 'Host chose the owl icon')
  for (const body of ['AVATAR dragon Pip', 'AVATAR Fox Pip', 'AVATAR fox', 'AVATAR fox ', 'AVATAR  fox Pip',
    'AVATAR fox Pip\nMoss', 'AVATAR constructor Pip', 'avatar fox Pip', 'AVATAR 🦊 Pip'])
    assert.equal(avatarOf(event(body)), undefined, body)
  assert.equal(avatarOf({ sender: 'Pip', body: 'AVATAR fox Pip' }), undefined)
})

test('access is current for the host and for anyone invited and not since removed', () => {
  const event = body => ({ sender: '@parley', body })
  assert.deepEqual([...access([])], ['human'])
  const log = [event('GUEST INVITED Guest1'), event('GUEST INVITED Guest2'), event('GUEST REMOVED Guest1'),
    { sender: 'Pip', body: 'GUEST INVITED Pip' }, event('GUEST REMOVED Guest3')]
  assert.deepEqual([...access(log)], ['human', 'Guest2'])
  assert.deepEqual([...access([...log, event('GUEST INVITED Guest1')])], ['human', 'Guest2', 'Guest1'])
  assert.deepEqual([...people(log)], [['human', 'owner'], ['Guest1', 'participant'], ['Guest2', 'participant']])
})

test('in a shared room a profile change by `human` names the owner', () => {
  const rename = { sender: '@parley', body: 'RENAME Jo human' }, icon = { sender: '@parley', body: 'AVATAR owl human' }
  assert.equal(renameOf(rename, true).text, 'Owner set the display name to Jo')
  assert.equal(avatarOf(icon, true).text, 'Owner chose the owl icon')
  assert.equal(avatarOf({ sender: '@parley', body: 'AVATAR - human' }, true).text, 'Owner reset the icon')
  assert.equal(renameOf({ sender: '@parley', body: 'RENAME Sam Guest1' }, true).text, 'Guest1 set the display name to Sam')
  // Only true selects it, so a map index or a missing argument keeps the old words.
  for (const value of [undefined, false, 1, 'yes', {}]) {
    assert.equal(renameOf(rename, value).text, 'Host set the display name to Jo')
    assert.equal(avatarOf(icon, value).text, 'Host chose the owl icon')
  }
  assert.deepEqual([rename, rename].map(renameOf).map(r => r.text), Array(2).fill('Host set the display name to Jo'))
})
