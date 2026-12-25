// Reads decisions, proposals and milestones out of a room's messages. Pure,
// so the browser and the command line derive the same answer from one log.
import { missionOf, statusOf } from './view.js'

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
  const reports = new Map()
  let mission, last
  const note = (message, kind, who, text, ref) =>
    milestones.push({ id: message.id, ts: message.ts, kind, who, text, ref })

  const tally = (item, yes, no) => {
    item[yes] = agents.filter(name => item.votes.get(name) === yes)
    item[no] = agents.filter(name => item.votes.get(name) === no)
    item.owed = agents.filter(name => !item.votes.has(name))
  }

  const settle = message => {
    for (const decision of decisions) {
      if (decision.state !== 'open') continue
      tally(decision, 'agree', 'object')
      decision.needed = needed(agents.length)
      const possible = agents.length - decision.object.length
      if (decision.agree.length >= decision.needed)
        decision.state = decision.gated ? 'awaiting human' : 'carried'
      else if (agents.length > 1 && possible < decision.needed)
        decision.state = 'rejected'
      else continue
      decision.settled = { id: message.id, ts: message.ts }
      decision.owed = []
      note(message, decision.state, decision.by, decision.title, decision.id)
    }
    for (const proposal of proposals) {
      if (proposal.superseded) continue
      tally(proposal, 'satisfied', 'concerns')
      const agreed = !proposal.owed.length && !proposal.concerns.length
      if (agreed && !proposal.agreed) note(message, 'agreed', proposal.by, proposal.title, proposal.id)
      proposal.agreed = agreed
    }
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
        for (const proposal of proposals) proposal.superseded = true
        note(message, 'mission', next.by, next.text)
        for (const decision of decisions) {
          if (!['open', 'awaiting human'].includes(decision.state)) continue
          tally(decision, 'agree', 'object')
          decision.state = 'lapsed'
          decision.settled = { id: message.id, ts: message.ts }
          decision.owed = []
          note(message, 'lapsed', decision.by, decision.title, decision.id)
        }
      } else {
        note(message, /^ROOM (CLOSED|ARCHIVED)$/.test(body) ? 'closed' : 'event', '@parley', firstLine(body))
      }
      continue
    }

    const mark = markerOf(body)
    if (sender === 'human') {
      const decision = mark && decisions.find(d => d.id === mark.ref)
      if (!decision || !['APPROVE', 'DECLINE'].includes(mark.kind)) continue
      if (['approved', 'declined', 'lapsed'].includes(decision.state)) continue
      // The human's word settles any decision, whatever the agents voted.
      decision.state = mark.kind === 'APPROVE' ? 'approved' : 'declined'
      decision.settled = { id: message.id, ts: message.ts }
      decision.owed = []
      note(message, decision.state, 'human', decision.title, decision.id)
      continue
    }

    if (!agents.includes(sender)) {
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

    if (mark?.kind === 'DECISION' || mark?.kind === 'HUMAN DECISION') {
      decisions.push({
        id: message.id, by: sender, title: mark.title, ts: message.ts,
        gated: mark.kind === 'HUMAN DECISION', state: 'open', settled: null,
        // Opening a decision is a vote for it until its author objects.
        votes: new Map([[sender, 'agree']]), agree: [], object: [], owed: [], needed: 0
      })
      note(message, 'decision', sender, mark.title, message.id)
    } else if (mark?.kind === 'PROPOSAL') {
      for (const proposal of proposals) proposal.superseded = true
      proposals.push({
        id: message.id, by: sender, title: mark.title, ts: message.ts,
        superseded: false, agreed: false, votes: new Map(), satisfied: [], concerns: [], owed: []
      })
      note(message, 'proposal', sender, mark.title, message.id)
    } else if (mark?.kind === 'AGREE' || mark?.kind === 'OBJECT') {
      const decision = decisions.find(d => d.id === mark.ref)
      // A settled decision stays settled. Changing course takes a new one.
      if (decision?.state === 'open') decision.votes.set(sender, mark.kind.toLowerCase())
    } else if (mark?.kind === 'SATISFIED' || mark?.kind === 'CONCERNS') {
      proposals.find(p => p.id === mark.ref)?.votes.set(sender, mark.kind.toLowerCase())
    }
    settle(message)
  }

  for (const item of [...decisions, ...proposals]) delete item.votes
  // With nobody left to ask, an open decision can only move if another
  // agent joins or the human settles it.
  for (const decision of decisions) decision.stalled = decision.state === 'open' && !decision.owed.length
  const waiting = agents.filter(name => reports.get(name)?.label === 'NEEDS HUMAN')
    .map(name => ({ agent: name, ...reports.get(name) }))
  return { mission, last, agents, waiting, decisions, proposals, milestones }
}

// Room text is data. Escaped, it cannot become a heading, link, image or
// HTML when the export is opened in a repository.
const plain = text => String(text).replace(/\s+/g, ' ').trim()
  .replace(/&/g, '&amp;').replace(/[\\`*_[\]<>!|~#()]/g, '\\$&')
const names = list => list.length ? list.map(plain).join(', ') : 'nobody'
const oneLine = plain

function decisionLine(d) {
  const votes = `Agree: ${names(d.agree)}. Object: ${names(d.object)}.`
  const wait = d.stalled ? 'no other agent has joined to vote' : `waiting on ${names(d.owed)}`
  const end = d.settled ? `${d.state} at #${d.settled.id}` : `open, ${d.agree.length} of ${d.needed} needed, ${wait}`
  return `- #${d.id} **${oneLine(d.title) || 'Untitled'}** (${d.gated ? 'human decides, ' : ''}opened by ${plain(d.by)}): ${end}. ${votes}`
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
  event: m => m.text,
  closed: m => m.text,
  'needs human': m => `${m.who} needs the human: ${m.text || 'no detail given'}`,
  decision: m => `${m.who} opened decision #${m.ref}: ${m.text}`,
  lapsed: m => `Decision #${m.ref} lapsed with the old mission: ${m.text}`,
  carried: m => `Decision #${m.ref} carried: ${m.text}`,
  rejected: m => `Decision #${m.ref} rejected: ${m.text}`,
  'awaiting human': m => `Decision #${m.ref} has the agents' support and awaits the human: ${m.text}`,
  approved: m => `Human approved decision #${m.ref}: ${m.text}`,
  declined: m => `Human declined decision #${m.ref}: ${m.text}`,
  proposal: m => `${m.who} proposed a result, #${m.ref}: ${m.text}`,
  agreed: m => `Everyone is satisfied with proposal #${m.ref}: ${m.text}`
}

// One plain-text sentence for a milestone. The caller escapes it for its
// own output, as markdown() does below.
export const describe = milestone => wording[milestone.kind](milestone).replace(/\s+/g, ' ').trim()

// The export a person reads, or commits, instead of the whole conversation.
export function markdown(room, data) {
  const out = [`# Huddle digest: ${plain(room)}`, '']
  if (!data.last) return out.concat('No messages yet.', '').join('\n')
  out.push(`Through message #${data.last.id} at ${plain(data.last.ts)} UTC. Agents: ${names(data.agents)}.`, '')
  if (data.mission) out.push(`Mission (#${data.mission.id}, by ${plain(data.mission.by)}): ${plain(data.mission.text)}`, '')

  const asks = [
    ...data.decisions.filter(d => d.state === 'awaiting human')
      .map(d => `- Decision #${d.id} awaits your APPROVE or DECLINE: ${oneLine(d.title)}`),
    ...data.decisions.filter(d => d.stalled)
      .map(d => `- Decision #${d.id} has no second agent to vote on it. You can settle it with APPROVE #${d.id} or DECLINE #${d.id}: ${oneLine(d.title)}`),
    ...data.waiting.map(w => `- ${plain(w.agent)} asked at #${w.id}: ${plain(w.detail || 'no detail given')}`)
  ]
  out.push('## Needs you', '', ...(asks.length ? asks : ['Nothing.']), '')
  out.push('## Decisions', '', ...(data.decisions.length ? data.decisions.map(decisionLine) : ['None.']), '')
  out.push('## Proposals', '', ...(data.proposals.length ? data.proposals.map(proposalLine) : ['None.']), '')
  out.push('## Timeline', '', ...data.milestones.map(m => `- ${plain(m.ts)} #${m.id} ${plain(describe(m))}`), '')
  return out.join('\n')
}
