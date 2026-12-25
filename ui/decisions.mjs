// Reads decisions, proposals and milestones out of a room's messages. Pure,
// so the browser and the command line derive the same answer from one log.
import { avatarOf, guestOf, missionOf, roleHistory, renameOf, statusOf } from './view.js'

// A marker counts on the first line, or on the second directly after a
// status line, so a quoted example lower in a message is never a vote.
export function markerOf(body) {
  const lines = body.split('\n', 2).map(line => line.trim())
  // Only a status the interface accepts moves the marker down a line.
  const line = statusOf(body) ? lines[1] ?? '' : lines[0]
  let match = /^(HUMAN DECISION|DECISION|PROPOSAL)(?: \| (.*))?$/.exec(line)
  if (match) return { kind: match[1], title: (match[2] ?? '').trim() }
  // "#12oops" and "#12.5" name no message, while "#12," and "#12." name 12.
  match = /^(AGREE|OBJECT|APPROVE|DECLINE|SATISFIED|CONCERNS) #(\d+)(?=$|\s|[,.;:!?)](?:\s|$))/.exec(line)
  if (match) return { kind: match[1], ref: Number(match[2]) }
}

// Both of two, otherwise more than half. One agent alone settles nothing.
export function needed(agents) {
  return agents <= 2 ? 2 : Math.floor(agents / 2) + 1
}

const firstLine = body => body.split('\n', 1)[0].trim()

export function digest(messages) {
  const agents = [], decisions = [], proposals = [], milestones = []
  // Lookups and running counts keep a replay linear in the messages, apart
  // from the lists of names, however many handles and decisions a room has.
  const joined = new Set(), reports = new Map()
  const { roles, current: admitted, byId } = roleHistory(messages)
  const people = [...roles.keys()]
  const decisionAt = new Map(), proposalAt = new Map(), open = new Set(), awaiting = new Set()
  let mission, last, current, state = 'open'
  const shared = people.length > 1
  const note = (message, kind, who, text, ref) =>
    milestones.push({ id: message.id, ts: message.ts, kind, who, text, ref })

  // Every voter is an agent, so the counts always match these lists.
  const tally = (item, yes, no) => {
    item[yes] = agents.filter(name => item.votes.get(name) === yes)
    item[no] = agents.filter(name => item.votes.get(name) === no)
    item.owed = agents.filter(name => !item.votes.has(name))
  }
  const vote = (item, sender, choice) => {
    const before = item.votes.get(sender)
    if (before) item.count[before]--
    item.count[choice]++
    item.votes.set(sender, choice)
  }
  const finish = (decision, state, message, who) => {
    if (decision.state === 'open') {
      tally(decision, 'agree', 'object')
      decision.needed = needed(agents.length)
    }
    open.delete(decision)
    awaiting.delete(decision)
    if (state === 'awaiting human') awaiting.add(decision)
    decision.state = state
    decision.settled = { id: message.id, ts: message.ts }
    decision.owed = []
    note(message, state, who ?? decision.by, decision.title, decision.id)
  }
  const settle = (decision, message) => {
    if (decision.state !== 'open') return
    const need = needed(agents.length)
    if (decision.count.agree >= need) finish(decision, decision.gated ? 'awaiting human' : 'carried', message)
    else if (agents.length > 1 && agents.length - decision.count.object < need) finish(decision, 'rejected', message)
  }
  // The result on the table stops collecting verdicts when it is replaced.
  const supersede = () => {
    if (!current) return
    tally(current, 'satisfied', 'concerns')
    current.superseded = true
    current = undefined
  }

  for (const message of messages) {
    const { sender, body } = message
    last = { id: message.id, ts: message.ts }

    if (sender === '@parley') {
      const next = missionOf(message)
      if (next) {
        mission = next
        // A new mission asks for a new result, so earlier proposals lapse,
        // and so does any decision the old mission left unsettled.
        supersede()
        note(message, 'mission', next.by, next.text)
        const pending = decisions.length && [...open, ...awaiting].sort((a, b) => a.id - b.id)
        for (const decision of pending || []) finish(decision, 'lapsed', message)
      } else {
        const guest = guestOf(message)
        state = { 'ROOM CLOSED': 'closed', 'ROOM ARCHIVED': 'archived', 'ROOM REOPENED': 'open' }[body] ?? state
        note(message, /^ROOM (CLOSED|ARCHIVED)$/.test(body) ? 'closed' : 'event', '@parley',
          renameOf(message, shared)?.text ?? guest?.text ?? avatarOf(message, shared)?.text ?? firstLine(body))
      }
      continue
    }
    const mark = markerOf(body)
    // Only the owner settles a decision. Other people's comments never
    // become agent votes, verdicts, proposals or owner approvals.
    const role = byId.get(message.id)
    if (role) {
      if (sender !== 'human' && !joined.has(sender)) {
        joined.add(sender)
        note(message, 'guest joined', sender, role)
      }
      const decision = mark && role === 'owner' && decisionAt.get(mark.ref)
      if (!decision || !['APPROVE', 'DECLINE'].includes(mark.kind)) continue
      if (['approved', 'declined', 'lapsed'].includes(decision.state)) continue
      finish(decision, mark.kind === 'APPROVE' ? 'approved' : 'declined', message, sender)
      continue
    }

    // The proposal being replaced keeps the verdicts it had before this
    // message, so its author's arrival is not counted against it.
    if (mark?.kind === 'PROPOSAL') supersede()
    const arrived = !joined.has(sender)
    if (arrived) {
      joined.add(sender)
      agents.push(sender)
      note(message, 'joined', sender, '')
    }
    const status = statusOf(body)
    if (status) {
      const before = reports.get(sender)
      const asks = status.label === 'NEEDS HUMAN'
      if (asks && !(before?.label === status.label && before.detail === status.detail))
        note(message, 'needs human', sender, status.detail)
      reports.set(sender, { ...status, id: message.id, ts: message.ts })
    }

    let touched
    if (mark?.kind === 'DECISION' || mark?.kind === 'HUMAN DECISION') {
      touched = {
        id: message.id, by: sender, title: mark.title, ts: message.ts,
        gated: mark.kind === 'HUMAN DECISION', state: 'open', settled: null,
        // Opening a decision is a vote for it until its author objects.
        votes: new Map([[sender, 'agree']]), count: { agree: 1, object: 0 },
        agree: [], object: [], owed: [], needed: 0
      }
      decisions.push(touched)
      decisionAt.set(touched.id, touched)
      open.add(touched)
      note(message, 'decision', sender, mark.title, message.id)
    } else if (mark?.kind === 'PROPOSAL') {
      current = {
        id: message.id, by: sender, title: mark.title, ts: message.ts,
        superseded: false, agreed: false, votes: new Map(), count: { satisfied: 0, concerns: 0 },
        satisfied: [], concerns: [], owed: []
      }
      proposals.push(current)
      proposalAt.set(current.id, current)
      note(message, 'proposal', sender, mark.title, message.id)
    } else if (mark?.kind === 'AGREE' || mark?.kind === 'OBJECT') {
      const decision = decisionAt.get(mark.ref)
      // A settled decision stays settled. Changing course takes a new one.
      if (decision?.state === 'open') vote(touched = decision, sender, mark.kind.toLowerCase())
    } else if (mark?.kind === 'SATISFIED' || mark?.kind === 'CONCERNS') {
      const proposal = proposalAt.get(mark.ref)
      if (proposal) vote(proposal, sender, mark.kind.toLowerCase())
    }
    // A second agent is the only arrival that can settle a decision: it
    // makes the first one's objection to its own decision final.
    if (arrived && agents.length === 2) for (const decision of [...open]) settle(decision, message)
    else if (touched) settle(touched, message)
    if (current) {
      const agreed = current.count.satisfied === agents.length
      if (agreed && !current.agreed) note(message, 'agreed', current.by, current.title, current.id)
      current.agreed = agreed
    }
  }

  for (const decision of open) {
    tally(decision, 'agree', 'object')
    decision.needed = needed(agents.length)
  }
  if (current) tally(current, 'satisfied', 'concerns')
  for (const item of [...decisions, ...proposals]) {
    delete item.votes
    delete item.count
  }
  // With nobody left to ask, an open decision can only move if another
  // agent joins or the human settles it.
  for (const decision of decisions) decision.stalled = decision.state === 'open' && !decision.owed.length
  const waiting = agents.filter(name => reports.get(name)?.label === 'NEEDS HUMAN')
    .map(name => ({ agent: name, ...reports.get(name) }))
  // What the owner can settle with one click. A closed room takes no posts,
  // so nothing in it is actionable. The server checks a click against this
  // same list, so the buttons and the endpoint cannot disagree.
  // An explicit owner request can be answered before the recommendation
  // is complete, even if an agent from a previous session never returns.
  const pending = state !== 'open' ? [] : decisions.filter(d =>
    d.state === 'awaiting human' || d.stalled || (d.gated && d.state === 'open'))
    .map(d => ({
      id: d.id, kind: 'decision', title: d.title, author: d.by,
      reason: d.stalled ? 'stalled' : d.state === 'open' ? 'voting' : 'awaiting human',
      votes: { agree: [...d.agree], object: [...d.object] }
    }))
  // Requests that need words instead of a click: each agent's standing
  // NEEDS HUMAN report. Free text is never read as a question.
  const asks = waiting.map(w => ({ id: w.id, author: w.agent, title: w.detail }))
  const result = { mission, last, state, agents, people, roles, access: people.filter(name => admitted.has(name)), waiting, pending, asks, decisions, proposals, milestones }
  result.summary = summarize(result, reports, current, shared)
  return result
}

const clip = (text, most) => {
  const flat = String(text).replace(/\s+/g, ' ').trim()
  return flat.length > most ? flat.slice(0, most - 1).trimEnd() + '…' : flat
}
// A long text keeps its leading whole sentences when any fit, and otherwise
// stops between words.
const excerpt = (text, most) => {
  const flat = String(text).replace(/\s+/g, ' ').trim()
  if (flat.length <= most) return flat.replace(/([^.!?…])$/, '$1.')
  const head = flat.slice(0, most)
  const sentence = Math.max(head.lastIndexOf('. '), head.lastIndexOf('! '), head.lastIndexOf('? '))
  if (sentence > most / 3) return head.slice(0, sentence + 1) + ' …'
  const word = head.slice(0, most - 1).lastIndexOf(' ')
  return (word > most / 3 ? head.slice(0, word) : head.slice(0, most - 1)).trimEnd() + '…'
}
const several = (list, most = 24) => list.length > 3 ? `${list.length} agents` : list.length > 1
  ? list.slice(0, -1).map(name => clip(name, most)).join(', ') + ' and ' + clip(list.at(-1), most) : clip(list[0], most)

// A few plain sentences on where the room stands, from the log alone. It
// counts agents and quotes only the newest report, and clips every quoted
// name and title, so it stays one short paragraph in a busy room. The text
// is data: callers escape it for their output.
function summarize(data, reports, current, shared) {
  const out = [], who = shared ? 'the owner' : 'you', whose = shared ? "the owner's" : 'your'
  if (!data.last) return out
  if (data.mission) out.push('Mission: ' + excerpt(data.mission.text, 140))
  else out.push('No mission is set.')
  if (data.state !== 'open') out.push(`The room is ${data.state}.`)

  if (!data.agents.length) out.push('No agent has posted yet.')
  else {
    const phrase = { WORKING: 'working', REVIEWING: 'reviewing', 'NEEDS HUMAN': 'waiting for ' + who, RESOLVED: 'reporting it resolved' }
    const counts = new Map()
    for (const name of data.agents) {
      const text = phrase[reports.get(name)?.label] ?? 'without a status'
      counts.set(text, (counts.get(text) ?? 0) + 1)
    }
    const parts = [...counts].map(([text, count]) => `${count} ${text}`)
    const count = data.agents.length
    if (counts.get('without a status') === count)
      out.push(count === 1 ? 'The 1 agent has not reported a status.' : `None of the ${count} agents has reported a status.`)
    else out.push(count === 1 ? `1 agent, ${parts[0].slice(2)}.` : `${count} agents: ${parts.join(', ')}.`)
    // What was last said to be going on, in the agent's own words.
    let newest
    for (const name of data.agents) {
      const report = reports.get(name)
      // A resolved report's detail is only the proposal's number.
      if (report?.detail && report.label !== 'RESOLVED' && !(newest?.id > report.id)) newest = { name, ...report }
    }
    if (newest) out.push(`Latest report, from ${clip(newest.name, 24)} at #${newest.id}: “${clip(newest.detail, 80)}”.`)
  }

  if (current) {
    const title = clip(current.title, 80) || 'Untitled'
    const standing = current.agreed ? 'is agreed by every agent'
      : current.concerns.length ? `has concerns from ${several(current.concerns)}`
        : `awaits a verdict from ${several(current.owed)}`
    out.push(`Proposal #${current.id}, “${title}”, ${standing}.`)
  }

  // The newest decision, when it came after the proposal on the table and
  // is not about to be listed as needing an answer.
  const decision = data.decisions.at(-1)
  // A room that takes no posts cannot vote or be answered, so what it left
  // unfinished is reported as that and nothing is asked of anyone.
  const left = data.state === 'open' ? [] : data.decisions.filter(d => ['open', 'awaiting human'].includes(d.state))
  if (left.length === 1) out.push(`Decision #${left[0].id}, “${clip(left[0].title, 80) || 'Untitled'}”, was left unsettled when the room closed.`)
  else if (left.length) out.push(`${left.length} decisions were left unsettled when the room closed.`)
  else if (decision && !(current?.id > decision.id) && !data.pending.some(item => item.id === decision.id && item.reason !== 'voting')) {
    const fate = { open: 'is being voted on', carried: 'carried', rejected: 'was rejected', approved: 'was approved',
      declined: 'was declined', lapsed: 'lapsed with the old mission' }
    out.push(`Decision #${decision.id}, “${clip(decision.title, 80) || 'Untitled'}”, ${fate[decision.state]}.`)
  }

  const ids = data.pending.map(item => '#' + item.id)
  if (ids.length === 1) out.push(`Decision ${ids[0]}, “${clip(data.pending[0].title, 80) || 'Untitled'}”, needs ${whose} answer.`)
  else if (ids.length) out.push(`${ids.length > 3 ? ids.length + ' decisions' : 'Decisions ' + several(ids)} need ${whose} answer.`)
  // Only marked requests are tracked. A question in plain text is not.
  else if (!data.asks.length && data.state === 'open') out.push(`No recorded request is waiting for ${who}.`)
  return out
}

// Room text is data. Escaped, it cannot become a heading, link, image,
// list item, mention, formula or HTML when the export is opened in a
// repository. That covers a bare address a renderer would link by itself.
const plain = text => String(text).replace(/\s+/g, ' ').trim()
  .replace(/&/g, '&amp;').replace(/[\\`*_[\]<>!|~#()@$]/g, '\\$&')
  .replace(/:(?=\/\/)|(?<=\bwww)\.|(?<=\b(?:mailto|xmpp)):/gi, '\\$&')
  .replace(/^[-+=]|(?<=^\d+)\./, '\\$&')
const names = list => list.length ? list.map(plain).join(', ') : 'nobody'
const oneLine = plain

function decisionLine(d, shared) {
  const votes = `Agree: ${names(d.agree)}. Object: ${names(d.object)}.`
  const wait = d.stalled ? 'no other agent has joined to vote' : `waiting on ${names(d.owed)}`
  const state = d.state === 'awaiting human' && shared ? 'awaiting the owner' : d.state
  const end = d.settled ? `${state} at #${d.settled.id}` : `open, ${d.agree.length} of ${d.needed} needed, ${wait}`
  return `- #${d.id} **${oneLine(d.title) || 'Untitled'}** (${d.gated ? (shared ? 'owner decides, ' : 'human decides, ') : ''}opened by ${plain(d.by)}): ${end}. ${votes}`
}

function proposalLine(p) {
  const open = [p.concerns.length && `concerns from ${names(p.concerns)}`,
    p.owed.length && `waiting on ${names(p.owed)}`].filter(Boolean).join(', ')
  const state = p.superseded ? 'superseded' : p.agreed ? 'agreed by everyone' : open
  return `- #${p.id} **${oneLine(p.title) || 'Untitled'}** (by ${plain(p.by)}): ${state}. Satisfied: ${names(p.satisfied)}.`
}

const wording = {
  mission: m => `Mission set by ${m.who}: ${m.text}`,
  joined: m => `${m.who} joined`,
  'guest joined': m => `${m.who} joined as ${m.text === 'admin' ? 'an' : 'a'} ${m.text}`,
  event: m => m.text,
  closed: m => m.text,
  'needs human': (m, shared) => `${m.who} needs ${shared ? 'the owner' : 'the human'}: ${m.text || 'no detail given'}`,
  decision: m => `${m.who} opened decision #${m.ref}: ${m.text}`,
  lapsed: m => `Decision #${m.ref} lapsed with the old mission: ${m.text}`,
  carried: m => `Decision #${m.ref} carried: ${m.text}`,
  rejected: m => `Decision #${m.ref} rejected: ${m.text}`,
  'awaiting human': (m, shared) => `Decision #${m.ref} has the agents' support and awaits ${shared ? 'the owner' : 'the human'}: ${m.text}`,
  approved: (m, shared) => `${shared ? m.who : 'Human'} approved decision #${m.ref}: ${m.text}`,
  declined: (m, shared) => `${shared ? m.who : 'Human'} declined decision #${m.ref}: ${m.text}`,
  proposal: m => `${m.who} proposed a result, #${m.ref}: ${m.text}`,
  agreed: m => `Everyone is satisfied with proposal #${m.ref}: ${m.text}`
}

// One plain-text sentence for a milestone. The caller escapes it for its
// own output, as markdown() does below.
// In a room with guests, pass `true` so the one who approves is called the
// owner: "the human" could be any of several people. Only `true` counts, so
// the index that Array.map passes as a second argument changes nothing.
export const describe = (milestone, shared) =>
  wording[milestone.kind](milestone, shared === true).replace(/\s+/g, ' ').trim()

// The export a person reads, or commits, instead of the whole conversation.
export function markdown(room, data) {
  const out = [`# Huddle digest: ${plain(room)}`, '']
  if (!data.last) return out.concat('No messages yet.', '').join('\n')
  // Rooms without guests keep the text they always had. With guests, the
  // reader may be one, so nothing here says "you".
  const shared = data.people.length > 1
  const admitted = new Set(data.access)
  const person = name => `${plain(name)} (${data.roles.get(name)}${admitted.has(name) ? '' : ', access ended'})`
  const people = shared ? ` People: ${data.people.map(person).join(', ')}.` : ''
  out.push(`Through message #${data.last.id} at ${plain(data.last.ts)} UTC. Agents: ${names(data.agents)}.${people}`, '')
  out.push(data.summary.map(plain).join(' '), '')
  if (data.mission) out.push(`Mission (#${data.mission.id}, by ${plain(data.mission.by)}): ${plain(data.mission.text)}`, '')

  const asks = [
    // The same list the buttons use, so a closed room asks for no answer.
    ...data.pending.filter(d => d.reason === 'awaiting human')
      .map(d => `- Decision #${d.id} awaits ${shared ? "the owner's" : 'your'} APPROVE or DECLINE: ${oneLine(d.title)}`),
    ...data.pending.filter(d => d.reason === 'voting')
      .map(d => `- Decision #${d.id} can be answered while agents are still voting: ${oneLine(d.title)}`),
    ...data.pending.filter(d => d.reason === 'stalled')
      .map(d => `- Decision #${d.id} has no second agent to vote on it. ${shared ? 'The owner' : 'You'} can settle it with APPROVE #${d.id} or DECLINE #${d.id}: ${oneLine(d.title)}`),
    ...data.waiting.map(w => `- ${plain(w.agent)} asked at #${w.id}: ${plain(w.detail || 'no detail given')}`)
  ]
  out.push(shared ? '## Needs the owner' : '## Needs you', '', ...(asks.length ? asks : ['Nothing.']), '')
  out.push('## Decisions', '', ...(data.decisions.length ? data.decisions.map(d => decisionLine(d, shared)) : ['None.']), '')
  out.push('## Proposals', '', ...(data.proposals.length ? data.proposals.map(proposalLine) : ['None.']), '')
  out.push('## Timeline', '', ...data.milestones.map(m => `- ${plain(m.ts)} #${m.id} ${plain(describe(m, shared))}`), '')
  return out.join('\n')
}
