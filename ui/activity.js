import { $, el, button, color } from './view.js'
import { timeline } from './timeline.mjs'

const groups = {
  Work: ['work', 'resolved', 'handoff'],
  Review: ['review', 'verdict', 'proposal'],
  Decision: ['decision', 'approval', 'vote'],
  Help: ['help'],
  Message: ['message'],
  Event: ['event', 'mission']
}
const group = kind => Object.keys(groups).find(key => groups[key].includes(kind)) ?? 'Event'
const when = ts => new Date(ts.replace(' ', 'T') + 'Z')
const format = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const stamp = ts => format.format(when(ts))

function evidence(row, items, workspace) {
  for (const { label, value } of items) {
    row.append(el('small', 'evidence', 'Reported ' + label.toLowerCase() + ' · ' + value))
    if (label !== 'Commit' || !/^[0-9a-f]{7,40}$/i.test(value)) continue
    const commits = workspace?.commits ?? []
    const matches = commits.filter(c => c.hash.startsWith(value.toLowerCase()))
    const found = matches.length === 1
    const detail = found ? 'Recent Git history · ' + workspace.name + ' · ' + matches[0].subject
      : commits.length ? 'Unverified · No unique match in recent Git history' : 'Unverified · No Git history available'
    row.append(el('small', found ? 'evidence found' : 'evidence', detail))
  }
}

// Freeze the snapshot while someone is inspecting it. Each item opens the
// original message, even if a new report has arrived in the meantime.
export function showActivity({ room, messages, displayName, portrait, jump, workspace }) {
  const events = timeline(messages)
  const modal = $('activity'), chart = $('chart'), list = $('activityList')
  const byId = new Map(events.map(event => [event.id, event]))
  const lanes = new Map()
  const names = new Map()
  let first = Infinity, last = -Infinity
  for (const event of events) {
    const { sender, ts } = event
    if (!lanes.has(sender)) {
      lanes.set(sender, [])
      names.set(sender, displayName(sender))
    }
    lanes.get(sender).push(event)
    const t = +when(ts)
    first = Math.min(first, t)
    last = Math.max(last, t)
  }
  const label = e => names.get(e.sender)
  function entry(e) {
    const row = button('', () => { modal.close(); jump(e.id) }, 'activityEntry activity' + group(e.kind))
    const top = el('span', 'row')
    const clock = el('time', '', stamp(e.ts) + ' · #' + e.id)
    clock.title = e.ts + ' UTC'
    top.append(el('b', color(e.sender), label(e)), el('span', 'type', e.role ? e.role + ' · ' + e.kind : e.kind), clock)
    row.append(top, el('span', '', e.title))
    const ref = byId.get(e.ref)
    if (ref) row.append(el('small', '', '↳ ' + label(ref) + ' · #' + ref.id))
    evidence(row, e.evidence, workspace)
    return row
  }

  function select(items, name, control) {
    for (const node of chart.querySelectorAll('.lane [aria-pressed]'))
      node.setAttribute('aria-pressed', String(node === control))
    $('resetActivity').hidden = !control
    $('selection').textContent = name + ' · ' + items.length + (items.length === 1 ? ' entry' : ' entries')
    list.replaceChildren()
    list.scrollTop = 0
    let end = items.length
    function more() {
      const start = Math.max(0, end - 40)
      list.append(...items.slice(start, end).reverse().map(entry))
      end = start
      if (end) {
        const next = button('Show earlier entries', () => {
          const previous = next.previousElementSibling
          next.remove()
          more()
          previous.nextElementSibling.focus()
        }, 'more')
        list.append(next)
      }
    }
    more()
    if (!items.length) list.append(el('p', 'empty', 'The first post or mission will appear here.'))
  }
  function all() { select(events, 'All activity') }
  function filter(node, items, name) {
    node.setAttribute('aria-pressed', 'false')
    node.onclick = () => node.getAttribute('aria-pressed') === 'true' ? all() : select(items, name, node)
  }

  $('activityRoom').textContent = '#' + room + (events.length ? ' · through #' + events.at(-1).id : '')
  $('closeActivity').onclick = () => modal.close()
  $('resetActivity').onclick = all
  chart.replaceChildren()
  chart.hidden = !events.length
  modal.showModal()
  if (events.length) {
    const axis = el('div', 'axis')
    const range = el('div', 'range')
    const modes = el('div', 'scales')
    const clock = button('Time', () => scale(false))
    const order = button('Post order', () => scale(true))
    clock.id = 'clockOrder'
    order.id = 'postOrder'
    modes.append(clock, order)
    axis.append(modes, range)
    chart.append(axis)

    // Group close records into one mark. Use room order rather than global
    // message IDs when a long silence would compress most of the chart.
    let sequential
    const positions = new Map(events.map((e, i) => [e.id, i / (events.length - 1 || 1)]))
    const tracks = new Map()
    for (const [sender, items] of lanes) {
      const name = names.get(sender)
      const lane = el('div', 'lane')
      const who = button('', null, 'laneName')
      who.title = name
      if (sender !== '@parley') who.append(portrait(sender))
      who.append(el('b', 'truncate ' + color(sender), name), el('small', '', items.length))
      filter(who, items, name)
      const track = el('div', 'track')
      tracks.set(sender, track)
      lane.append(who, track)
      chart.append(lane)
    }
    function plot(sender, items, slots) {
      const name = names.get(sender)
      const track = tracks.get(sender)
      track.replaceChildren()
      const bins = new Map()
      for (const e of items) {
        const pos = sequential ? positions.get(e.id) : (+when(e.ts) - first) / (last - first || 1)
        const slot = Math.min(slots - 1, Math.floor(pos * slots))
        if (!bins.has(slot)) bins.set(slot, [])
        bins.get(slot).push(e)
      }
      for (const [slot, bin] of bins) {
        const e = bin.at(-1)
        const pulse = button('', null, 'pulse activity' + group(e.kind))
        pulse.style.gridColumn = String(slot + 1)
        pulse.title = name + ' · ' + stamp(e.ts) + ' · ' + (bin.length > 1 ? bin.length + ' entries' : e.title)
        pulse.setAttribute('aria-label', pulse.title)
        pulse.append(bin.length === 1 ? el('span') : el('span', 'cluster', bin.length > 99 ? '99+' : bin.length))
        filter(pulse, bin, name + ' · ' + stamp(bin[0].ts))
        track.append(pulse)
      }
    }
    let slots
    function resize() {
      const next = Math.max(1, Math.floor(range.clientWidth / 32))
      if (slots === next) return
      slots = next
      chart.style.setProperty('--slots', slots)
      for (const [sender, items] of lanes) plot(sender, items, slots)
    }
    function scale(byPost) {
      sequential = byPost
      clock.setAttribute('aria-pressed', String(!byPost))
      order.setAttribute('aria-pressed', String(byPost))
      range.replaceChildren(el('span', '', byPost ? 'First post' : format.format(first)))
      if (byPost || format.format(first) !== format.format(last))
        range.append(el('span', '', byPost ? 'Latest post' : format.format(last)))
      slots = undefined
      resize()
      all()
    }
    const observer = new ResizeObserver(resize)
    observer.observe(range)
    modal.addEventListener('close', () => observer.disconnect(), { once: true })
    scale(false)
    const legend = el('div', 'legend')
    for (const key of Object.keys(groups)) legend.append(el('span', 'key activity' + key, key))
    legend.append(el('small', '', 'Numbers group entries by latest type. Reports are unverified.'))
    chart.append(legend)
  }
  all()
}
