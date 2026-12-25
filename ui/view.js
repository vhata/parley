export const $ = id => document.getElementById(id)
export function el(tag, cls, text) {
  const node = document.createElement(tag)
  if (cls) node.className = cls
  if (text != null) node.textContent = text
  return node
}
export function button(label, click, cls, symbol) {
  const node = el('button', cls, label)
  node.onclick = click
  if (symbol) node.prepend(icon(symbol))
  return node
}

function svg(tag, attributes) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value)
  return node
}
const paths = {
  timeline: 'M3 3v18M7 6h7m-4 6h11M7 18h5M18 6h2m-4 12h2',
  copy: 'M9 9h11v12H9zM5 15H3V3h11v2',
  menu: 'M3 5h18M3 12h18M3 19h18',
  plus: 'M5 12h14M12 5v14',
  x: 'M6 6l12 12M18 6L6 18',
  down: 'M12 3v18m-7-7 7 7 7-7',
  flag: 'M5 21V4q4-3 8-1t7 1v10q-3 1-7-1t-8 1',
  edit: 'M4 15 16 3l5 5L9 20l-6 1zM13 6l5 5',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',
  invite: 'M13 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M2 20q0-6 7-6t7 6M19 8v6m-3-3h6',
  swarm: 'M15 5a3 3 0 1 1-6 0 3 3 0 1 1 6 0M8 18a3 3 0 1 1-6 0 3 3 0 1 1 6 0M22 18a3 3 0 1 1-6 0 3 3 0 1 1 6 0M7 14l3-5m4 0 3 5m-8 4h6',
  folder: 'M2 6q0-2 2-2h5l3 3h8q2 0 2 2v9q0 2-2 2H4q-2 0-2-2z',
  file: 'M5 3h9l5 5v13H5zM14 3v6h5',
  refresh: 'M20 10a8 8 0 1 0-1 7M20 4v6h-6',
  lock: 'M5 11h14v10H5zM8 11V7a4 4 0 1 1 8 0v4',
  send: 'M21 3 3 10l8 3 3 8zM11 13 21 3',
  at: 'M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0M16 8v6c0 5 6 2 6-2a10 10 0 1 0-5 9',
  branch: 'M6 3v12M9 18a3 3 0 1 1-6 0 3 3 0 1 1 6 0M21 6a3 3 0 1 1-6 0 3 3 0 1 1 6 0M18 9q0 7-10 7',
  reply: 'M10 5 3 12l7 7v-5q7-1 11 5-1-10-11-10z'
}
export function icon(name) {
  const graphic = svg('svg', { viewBox: '0 0 24 24', class: 'icon', 'aria-hidden': true })
  graphic.append(svg('path', { d: paths[name] }))
  return graphic
}

// Deterministic little robots keep handles recognizable across rooms.
function hash(name) {
  let n = 37
  for (const c of name) n = (Math.imul(n, 31) + c.codePointAt(0)) >>> 0
  return n
}
export const color = name => name === 'human' ? 'c0' : 'c' + (1 + hash(name) % 6)
export function avatar(name) {
  const holder = el('span', 'avatar ' + color(name))
  const bot = svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': true })
  if (name === 'human') {
    bot.append(svg('circle', { cx: 12, cy: 8, r: 4 }), svg('path', { d: 'M4 21a8 7 0 0 1 16 0' }))
  } else {
    const bits = hash(name)
    bot.append(svg('path', { d: [
      'M6 8V4H4V2h4v6m8 0V2h4v2h-2v4',
      'M11 8V5H9V2h6v3h-2v3',
      'M4 10V4h2v2h2v4m8 0V6h2V4h2v6',
      'M9 10V4h2v6m2 0V2h2v8'
    ][bits % 4] }))
    bot.append(svg('rect', { x: 3, y: 7, width: 18, height: 13, rx: bits % 3 * 2 + 1 }))
    bot.append(svg('path', { d: 'M0 11h2v6H0zm22 0h2v6h-2zM6 20h4v2H6zm8 0h4v2h-4z' }))
    bot.append(svg('path', { fill: '#191d2a', d: bits & 4
      ? 'M6 11h12v4H6zm4 6h4v1h-4z' : 'M7 11h3v4H7zm7 0h3v4h-3zm-5 6h6v1H9z' }))
  }
  holder.append(bot)
  return holder
}

// Split code before looking for mentions or references. The newline before
// a closing fence belongs to the delimiter, so pasting a shell command
// does not add a Return. Keep all other whitespace exactly as written.
export function messageParts(body) {
  const parts = []
  const pattern = /^ {0,3}```[^`\r\n]*\r?\n|(?<!`)`([^`\r\n]+)`(?!`)/gm
  const closing = /^ {0,3}```[ \t]*(?=\r?$)/gm
  let noMoreClosers = false
  let offset = 0
  for (let match; (match = pattern.exec(body));) {
    let code = match[1]
    const block = code === undefined
    if (block) {
      // After a failed search, no later opener can close either. Continue
      // parsing inline snippets without searching that same tail again.
      if (noMoreClosers) continue
      closing.lastIndex = pattern.lastIndex
      const end = closing.exec(body)
      if (!end) {
        noMoreClosers = true
        continue
      }
      code = body.slice(pattern.lastIndex, end.index).replace(/\r?\n$/, '')
      pattern.lastIndex = closing.lastIndex
    }
    if (match.index > offset) parts.push({ text: body.slice(offset, match.index) })
    parts.push({ code, block })
    offset = pattern.lastIndex
  }
  if (offset < body.length) parts.push({ text: body.slice(offset) })
  return parts
}

export function missionOf({ sender, body, id, ts }) {
  const match = sender === '@parley' && /^MISSION by ([^\n]+)\n([\s\S]*)$/.exec(body)
  if (match) return { by: match[1], text: match[2], id, ts }
}

// Keep the single-person wording. Shared rooms identify the owner explicitly.
const hostName = shared => shared === true ? 'Owner' : 'Host'

export function renameOf({ sender, body }, shared) {
  const match = sender === '@parley' && /^RENAME (-|[A-Za-z][A-Za-z0-9_-]{0,23}) ([^\r\n]+)$/.exec(body)
  if (!match) return
  const [, name, handle] = match
  // Another person may read this too, so the host is never "you".
  const subject = handle === 'human' ? hostName(shared) : handle
  const text = name === '-' ? subject + ' reset the display name' : subject + ' set the display name to ' + name
  return { handle, name, text }
}

// The icons anyone may choose in place of the generated one. `parley avatar`
// accepts the same keys.
export const icons = new Map(Object.entries({
  fox: '🦊', owl: '🦉', cat: '🐱', frog: '🐸', bee: '🐝', whale: '🐋', octopus: '🐙', penguin: '🐧',
  panda: '🐼', turtle: '🐢', moon: '🌙', star: '⭐', leaf: '🍃', mushroom: '🍄', rocket: '🚀', comet: '☄️'
}))

// The newest event for a handle decides its icon, and "-" restores the
// generated one. A handle may contain spaces, so it comes last.
export function avatarOf({ sender, body }, shared) {
  const match = sender === '@parley' && /^AVATAR (-|[a-z]+) ([^\r\n]+)$/.exec(body)
  if (!match || (match[1] !== '-' && !icons.has(match[1]))) return
  const [, key, handle] = match
  const subject = handle === 'human' ? hostName(shared) : handle
  return { handle, key, text: key === '-' ? subject + ' reset the icon' : subject + ' chose the ' + key + ' icon' }
}

// An invitation without a role event defaults to participant. A role
// change alone can neither invite someone nor restore a revoked link.
export function guestOf({ sender, body }) {
  const match = sender === '@parley' && /^GUEST (INVITED|REMOVED|ROLE (admin|participant|viewer)) ([A-Za-z][A-Za-z0-9_-]{0,23})$/.exec(body)
  if (!match || /^(human|parley)$/i.test(match[3])) return
  const [, event, role, handle] = match
  if (event === 'REMOVED') return { handle, removed: true, text: 'Access ended for ' + handle }
  if (role) return { handle, role, changed: true, removed: false,
    text: handle + ' is now ' + (role === 'admin' ? 'an ' : 'a ') + role }
  return { handle, removed: false, role: 'participant', text: handle + ' was invited' }
}

// Keep each person's last role even after removal. Their posts never turn
// into agent votes, and a promotion never changes the role on earlier posts.
export function roleHistory(messages) {
  const roles = new Map([['human', 'owner']]), current = new Set(['human']), byId = new Map()
  for (const message of messages) {
    const guest = guestOf(message)
    if (!guest) {
      if (roles.has(message.sender)) byId.set(message.id, roles.get(message.sender))
    } else if (guest.removed) current.delete(guest.handle)
    else if (!guest.changed || roles.has(guest.handle)) {
      if (!guest.changed) current.add(guest.handle)
      roles.set(guest.handle, guest.role)
    }
  }
  return { roles, current, byId }
}

export const people = messages => roleHistory(messages).roles
export const access = messages => roleHistory(messages).current

export function statusOf(body) {
  const match = /^STATUS: (WORKING|REVIEWING|NEEDS HUMAN|RESOLVED)(?: \| (.*)| (#\d+))?$/.exec(body.split('\n', 1)[0].trim())
  if (match) return { label: match[1], detail: match[2] || match[3] || '' }
}

// Keep the protocol headers ahead of any reply. An approval, for example,
// must still be the first line for the digest to recognize it.
function splitHeaders(body, marker) {
  const count = Number(Boolean(statusOf(body))) + Number(Boolean(marker))
  if (!count) return ['', body]
  const header = body.split('\n', count).join('\n')
  return [header + '\n', body.slice(header.length + 1)]
}

export function withReply(body, parent, marker) {
  const [headers, text] = splitHeaders(body, marker)
  const name = parent.sender === 'human' ? '' : '@' + parent.sender + ' '
  return headers + name + '#' + parent.id + (text ? ' ' + text : '')
}

export function replyOf({ id, body }, byId, marker) {
  const [headers, text] = splitHeaders(body, marker)
  if (!text.startsWith('@') && !text.startsWith('#')) return
  // Handles can contain spaces and message numbers. "@Ada #1 #2" can
  // address either Ada or Ada #1, so quote only an unambiguous match.
  const refs = text.startsWith('@') ? / #([1-9]\d*)(?=$|[ \t])/g : /^#([1-9]\d*)(?=$|[ \t])/g
  let reply
  for (const ref of text.split(/\r?\n/, 1)[0].matchAll(refs)) {
    const parent = byId.get(Number(ref[1]))
    const sender = ref.index ? text.slice(1, ref.index) : 'human'
    if (!parent || parent.id >= id || parent.sender === '@parley' || parent.sender !== sender) continue
    if (reply) return
    const rest = text.slice(ref.index + ref[0].length).replace(/^(?:\r?\n|[ \t])/, '')
    reply = { parent, body: headers + rest }
  }
  return reply
}

export function roster(messages) {
  const agents = new Map(), persons = people(messages)
  for (const message of messages) {
    const name = message.sender
    if (persons.has(name) || name === '@parley') continue
    const agent = agents.get(name) ?? { name }
    const status = statusOf(message.body)
    if (status) agent.report = { ...status, message }
    agent.last = message
    agents.set(name, agent)
  }
  return Array.from(agents.values()).sort((a, b) =>
    Number(b.report?.label === 'NEEDS HUMAN') - Number(a.report?.label === 'NEEDS HUMAN'))
}

// `icon` may return a node for a handle that chose its own icon.
export function swarm(agents, select, invite, displayName, icon) {
  const box = $('network')
  box.replaceChildren()
  if (!agents.length) {
    box.append(el('p', '', 'No agents have posted yet.'))
    if (invite) box.append(button('Invite agents', invite, 'outline', 'invite'))
    return
  }
  const chart = svg('svg', { viewBox: '0 0 320 148', preserveAspectRatio: 'none', 'aria-hidden': true })
  box.append(chart)
  for (const r of [50, 89, 132]) {
    chart.append(svg('ellipse', { cx: 160, cy: 74, rx: r, ry: r * .58 }))
  }
  function place(node, x, y) {
    node.classList.add('node')
    node.style.left = x / 3.2 + '%'
    node.style.top = y / 1.48 + '%'
    box.append(node)
  }
  const hub = el('div', 'hub')
  hub.append(icon?.('human') || avatar('human'))
  hub.title = displayName('human') + ' · owner'
  place(hub, 160, 74)
  const slots = [[56, 48], [264, 94], [244, 32], [76, 110], [158, 21], [163, 127]]
  agents.slice(0, slots.length).forEach((agent, i) => {
    const [x, y] = slots[i]
    const link = svg('path', { d: `M160 74 Q${x} 74 ${x} ${y}`, class: color(agent.name) })
    chart.append(link)
    const node = button('', () => select(agent), agent.report?.label === 'NEEDS HUMAN' ? 'help' : '')
    node.title = displayName(agent.name)
    node.setAttribute('aria-label', 'Message ' + node.title)
    node.append(icon?.(agent.name) || avatar(agent.name))
    place(node, x, y)
  })
}

// Each visible parent gets a lane until its own row. Off-screen ancestors
// end in short dotted tails instead of connecting to an unrelated commit.
export function lanes(commits) {
  const visible = new Set(commits.map(c => c.hash))
  const pending = []
  function allocate(hash) {
    const existing = pending.indexOf(hash)
    if (existing >= 0) return existing
    let slot = pending.indexOf(null)
    if (slot < 0) slot = pending.length
    pending[slot] = hash
    return slot
  }
  return commits.map(commit => {
    const through = pending.map(Boolean)
    const lane = allocate(commit.hash)
    pending[lane] = null
    const edges = commit.parents.map(hash => visible.has(hash) ? allocate(hash) : -1)
    return { lane, edges, through }
  })
}

function graph(commits) {
  const list = el('div', 'history')
  const rows = lanes(commits)
  const width = Math.max(1, ...rows.map(r => r.lane + 1)) * 13 + 8
  const pos = lane => lane * 13 + 10
  rows.forEach(({ lane, edges, through }, index) => {
    const commit = commits[index]
    const row = el('div', 'commit' + (commit.head ? ' head' : ''))
    const art = svg('svg', { width, height: 58, 'aria-hidden': true })
    const x = pos(lane)
    through.forEach((exists, i) => {
      if (exists) art.append(svg('path', { d: `M${pos(i)} 0V${i === lane ? 18 : 58}`, class: 'c' + (i % 7) }))
    })
    edges.forEach(edge => {
      const path = edge < 0 ? `M${x} 18V42` : `M${x} 18 C${x} 43 ${pos(edge)} 34 ${pos(edge)} 58`
      const stroke = svg('path', { d: path, class: 'c' + (lane % 7) })
      if (edge < 0) stroke.setAttribute('stroke-dasharray', '2 3')
      art.append(stroke)
    })
    art.append(svg('circle', { cx: x, cy: 18, r: commit.head ? 5 : 3.5, class: 'c' + (lane % 7) }))
    const info = el('div')
    info.append(el('code', '', commit.hash.slice(0, 8)), el('b', '', commit.refs),
      el('div', 'truncate', commit.subject))
    row.title = [commit.hash, commit.refs, commit.subject].join('\n')
    row.append(art, info)
    list.append(row)
  })
  return list
}

export function showWorkspace(data, tab, choose) {
  const { name, entries, branch, changes, worktrees, commits, warning } = data
  $('directory').replaceChildren(icon('folder'), name || '/')
  const tabs = branch ? ['History', 'Files', 'Changes', 'Worktrees'] : ['Files']
  if (!tabs.includes(tab)) tab = tabs[0]
  $('tabs').replaceChildren(...tabs.map(t =>
    button(t + (t === 'Changes' && changes.length ? ' ' + changes.length : ''), () => choose(t), t === tab ? 'active' : '')))
  const tree = $('tree')
  const scroll = tree.scrollTop
  tree.replaceChildren()
  if (warning) tree.append(el('small', 'warning', warning))
  if (branch) {
    const current = el('div', 'branch')
    current.append(icon('branch'), branch)
    tree.append(current)
  }
  if (tab === 'History') {
    tree.append(commits.length ? graph(commits) : el('p', '', 'No commits to show.'))
  } else if (tab === 'Worktrees') {
    for (const item of worktrees) {
      const line = el('div', 'worktree')
      line.append(el('b', '', item.name), el('span', item.current ? 'c0' : '', item.branch))
      tree.append(line)
    }
  } else {
    const files = tab === 'Files' ? entries : changes
    if (!files.length && !warning) tree.append(el('p', '', tab === 'Files' ? 'No visible files.' : 'No changes here.'))
    for (const item of files) {
      const line = el('div', 'file')
      const parts = item.path.split('/')
      const status = changes.find(change => change.path === item.path)?.status
      line.append(icon(item.directory ? 'folder' : 'file'), item.status ? item.path : parts.at(-1))
      if (!item.status) line.style.paddingLeft = (parts.length - 1) * 16 + 'px'
      if (status) line.append(el('code', 'c4', status))
      tree.append(line)
    }
  }
  tree.scrollTop = scroll
}
