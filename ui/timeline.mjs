import { avatarOf, guestOf, people, missionOf, renameOf, replyOf, statusOf } from './view.js'
import { markerOf } from './decisions.mjs'

const reports = { WORKING: 'work', REVIEWING: 'review', 'NEEDS HUMAN': 'help', RESOLVED: 'resolved' }
const first = text => text.trim().split('\n', 1)[0].trim()
const short = text => text.length > 180 ? text.slice(0, 179).replace(/[\uD800-\uDBFF]$/, '') + '…' : text

const alone = '(?![\\w/-]|\\.\\w)'
const prose = new RegExp('\\b(?:commit|revision|sha)[: ]+([a-f0-9]{7,40})' + alone + '|`([a-f0-9]{7,40})`' +
  '|(?<![\\w./@-])([a-f0-9]{40})' + alone + '|\\b(?:at|from|to) ([a-f0-9]{7,40})' + alone, 'gi')

// Only direct reports, never a Git lookup or an assertion that a check passed.
// Bound the preview. The source message always retains the complete evidence.
function evidenceOf(body) {
  const items = []
  // Prefer the longer spelling when a post repeats a commit in short form.
  function commit(hash) {
    const other = items.find(e => e.label === 'Commit' && /^[a-f0-9]{7,40}$/.test(e.value)
      && (hash.startsWith(e.value) || e.value.startsWith(hash)))
    if (!other) items.push({ label: 'Commit', value: hash })
    else if (hash.length > other.value.length) other.value = hash
  }
  let fenced = false
  for (const line of body.split(/\r?\n/)) {
    if (items.length >= 12) break
    if (/^ {0,3}```/.test(line)) {
      fenced = !fenced
      continue
    }
    if (fenced || /^\s*>/.test(line)) continue
    const field = /^(File|Worktree|Branch|Commit|Check|Handoff):[ \t]+(.+)$/.exec(line)
    if (field && field[2].trim()) {
      const value = field[2].trim()
      if (field[1] === 'Commit' && /^(?:[a-f0-9]{7,40}|`[a-f0-9]{7,40}`)$/i.test(value))
        commit(value.replaceAll('`', '').toLowerCase())
      else items.push({ label: field[1], value: short(value) })
      continue
    }
    // Older posts often mention a commit in prose instead of a dedicated line.
    // Besides a labelled or quoted hash, a complete one stands on its own
    // and a shorter one needs "at", "from" or "to" before it. A hash inside
    // a handle, a path or a longer word is never one of these.
    for (const match of line.matchAll(prose)) {
      if (items.length >= 12) break
      const hash = (match[1] || match[2] || match[3] || match[4]).toLowerCase()
      if (!match[1] && (!/\d/.test(hash) || !/[a-f]/.test(hash))) continue
      commit(hash)
    }
  }
  return items
}

// A marker describes what the sender reported. Only the digest tallies it.
// A person's markers are plain text, except that anyone whose access is
// current approves or declines.
function actionOf(mark, person, current, targets) {
  if (!mark) return
  const { kind, ref, title } = mark
  const human = person
  if (person && !current) return
  if (!human) {
    if (kind === 'PROPOSAL') return { kind: 'proposal', title: title || kind }
    if (kind === 'DECISION' || kind === 'HUMAN DECISION') return { kind: 'decision', title: title || kind }
  }
  const target = targets.get(ref)
  const action = kind + ' #' + ref
  if (target === 'decision') {
    if (human && ['APPROVE', 'DECLINE'].includes(kind)) return { kind: 'approval', title: action, ref }
    if (!human && ['AGREE', 'OBJECT'].includes(kind)) return { kind: 'vote', title: action, ref }
  }
  if (!human && target === 'proposal' && ['SATISFIED', 'CONCERNS'].includes(kind))
    return { kind: 'verdict', title: action, ref }
}

function reportOf(body, targets) {
  const status = statusOf(body)
  const [line, next] = body.split('\n', 2).map(line => line.trim())
  // Earlier rooms used these headers before the current marker format.
  const proposal = status ? next : line
  if (/^PROPOSED RESOLUTION\b/.test(proposal)) return { kind: 'proposal', title: proposal }
  const help = /^STATUS: NEEDS HUMAN (\(.+)$/.exec(line)
  if (help) return { kind: 'help', title: help[1] }
  const resolved = /^STATUS: (RESOLVED #(\d+)[.,:]?(?: .*)?)$/.exec(line)
  if (resolved && targets.get(Number(resolved[2])) === 'proposal')
    return { kind: 'resolved', title: resolved[1], ref: Number(resolved[2]) }
  if (status) return { kind: reports[status.label], title: status.detail || status.label }
}

// One moment per source message in log order. IDs may skip, timestamps may
// tie and stretches without posts say nothing about who was working.
export function timeline(messages) {
  const byId = new Map(), targets = new Map(), guests = new Set(), current = new Set(['human'])
  // An invitation anywhere in the log decides how the host is named in it.
  const shared = people(messages).size > 1
  return messages.map(message => {
    const { id, ts, sender, body } = message
    if (sender === '@parley') {
      const mission = missionOf(message)
      const guest = guestOf(message)
      if (guest && !guest.removed) guests.add(guest.handle)
      if (guest?.removed) current.delete(guest.handle)
      else if (guest) current.add(guest.handle)
      const title = mission ? mission.by + ' · ' + first(mission.text)
        : renameOf(message, shared)?.text ?? guest?.text ?? avatarOf(message, shared)?.text ?? first(body)
      return { id, ts, sender, kind: mission ? 'mission' : 'event', title: short(title), evidence: [] }
    }
    const marker = markerOf(body)
    const reply = replyOf(message, byId, marker)
    const text = reply?.body ?? body
    const evidence = evidenceOf(text)
    const handoff = evidence.find(e => e.label === 'Handoff')
    const person = sender === 'human' || guests.has(sender)
    const action = actionOf(marker, person, current.has(sender), targets) ?? (person ? undefined : reportOf(body, targets))
    const kind = action?.kind ?? (handoff ? 'handoff' : 'message')
    const title = action?.title ?? handoff?.value ?? (first(text) || first(body))
    const entry = { id, ts, sender, kind, title: short(title), evidence }
    if (action?.ref || reply) entry.ref = action?.ref ?? reply.parent.id
    if (kind === 'decision' || kind === 'proposal') targets.set(id, kind)
    byId.set(id, message)
    return entry
  })
}
