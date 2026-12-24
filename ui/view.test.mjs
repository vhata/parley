import test from 'node:test'
import assert from 'node:assert/strict'
import { lanes, missionOf, roster } from './view.js'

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
