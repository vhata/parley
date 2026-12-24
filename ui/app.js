import { $, el, button, icon, avatar, color, missionOf, statusOf, roster, swarm, showWorkspace } from './view.js'

const token = location.hash.slice(1) || sessionStorage.getItem('key')
if (location.hash) {
  sessionStorage.setItem('key', token)
  history.replaceState(null, '', '/')
}
for (const node of document.querySelectorAll('[data-icon]')) node.prepend(icon(node.dataset.icon))
$('me').append(avatar('human'))

async function api(path, body) {
  const response = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: 'Bearer ' + token },
    body: body && JSON.stringify(body)
  })
  const data = await response.json()
  if (!response.ok) throw new Error(data.error)
  return data
}

let noticeTimer
function notify(message) {
  $('notice').textContent = message
  $('notice').hidden = false
  clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => { $('notice').hidden = true }, 5000)
}

function panel(id) {
  for (const name of ['details', 'sidebar']) $(name).classList.toggle('open', name === id)
  $('shade').hidden = !id
}
$('inspect').onclick = () => panel('details')
$('menu').onclick = () => panel('sidebar')
for (const item of document.querySelectorAll('[data-dismiss]')) item.onclick = () => panel()

function dialog(title, items, label, action) {
  $('heading').textContent = title
  $('content').replaceChildren(...items)
  $('error').textContent = ''
  const submit = $('confirm')
  submit.hidden = !label
  submit.disabled = false
  submit.textContent = label
  submit.onclick = async () => {
    submit.disabled = true
    try {
      await action()
      $('modal').close()
    } catch (err) {
      $('error').textContent = err.message
    } finally {
      submit.disabled = false
    }
  }
  $('modal').showModal()
  $('content').querySelector('input,textarea,button')?.focus()
}
$('cancel').onclick = () => $('modal').close()

const drafts = new Map()
const seen = new Map()
let rooms = [], room, messages = [], agents = [], mission
let closed = false, sending = false, generation = 0, timer
const feed = $('feed')
const input = $('message')
const time = ts => new Date(ts.replace(' ', 'T') + 'Z')
const clock = ts => time(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const day = ts => time(ts).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' })
const readingEnd = () => feed.scrollHeight - feed.scrollTop - feed.clientHeight < 48
const cursor = () => messages.at(-1)?.id ?? 0
const visibleName = name => name.trim() ? name : JSON.stringify(name)

function renderRooms() {
  const list = rooms.slice()
  for (const name of new Set([room, ...drafts.keys()])) {
    if (!list.some(item => item.room === name)) list.unshift({ room: name, latest: 0 })
  }
  const nodes = []
  for (const item of list) {
    const name = item.room
    const link = button('', () => switchRoom(name), 'room')
    link.title = name
    link.append(item.closed ? icon('lock') : el('span', 'hash', '#'), el('span', 'truncate', visibleName(name)))
    if (name === room) link.setAttribute('aria-current', 'page')
    else if ((seen.get(name) ?? 0) < item.latest) {
      link.append(el('span', 'unread'))
      link.setAttribute('aria-label', name + ', unread messages')
    }
    if (name !== room && drafts.has(name)) link.append(icon('edit'))
    nodes.push(link)
  }
  $('rooms').replaceChildren(...nodes)
}

function switchRoom(name) {
  panel()
  if (name === room) return
  if (room && input.value) drafts.set(room, input.value)
  else drafts.delete(room)
  generation++
  room = name
  messages = []
  mission = undefined
  closed = Boolean(rooms.find(item => item.room === room)?.closed)
  $('name').textContent = visibleName(room)
  $('search').value = ''
  $('searchbar').hidden = true
  input.value = drafts.get(name) ?? ''
  renderRooms()
  render(true)
  sync()
}

$('new').onclick = () => {
  const field = el('input')
  field.placeholder = 'e.g. release-checks'
  field.setAttribute('aria-label', 'Room name')
  field.maxLength = 120
  dialog('Start a room', [field, el('p', '', 'Your first message or mission creates the room for everyone.')],
    'Open room', () => {
      const name = field.value.trim()
      if (!name) throw new Error('Enter a room name.')
      switchRoom(name)
    })
  field.onkeydown = event => { if (event.key === 'Enter') $('confirm').click() }
}

async function invite() {
  const target = room
  try {
    const path = '/prompt?room=' + encodeURIComponent(target)
    const { prompt } = await api(path)
    if (target !== room || closed) return
    const text = el('textarea')
    text.readOnly = true
    text.rows = 9
    text.value = prompt
    text.setAttribute('aria-label', 'Invitation')
    const option = el('label', 'row workflow')
    const include = el('input')
    include.type = 'checkbox'
    option.append(include, 'Include guidance on TODOs, checks and pull requests')
    const feedback = el('p')
    feedback.setAttribute('role', 'status')
    let extended
    include.onchange = async () => {
      if (include.checked && !extended) {
        feedback.textContent = 'Loading workflow…'
        include.disabled = $('confirm').disabled = true
        $('error').textContent = ''
        try {
          extended = (await api(path + '&workflow=1')).prompt
        } catch {
          include.checked = false
          if (include.isConnected) $('error').textContent = 'Could not load the repository workflow.'
        } finally {
          if (include.isConnected) include.disabled = $('confirm').disabled = false
        }
      }
      text.value = include.checked ? extended : prompt
      feedback.textContent = include.checked ? 'Workflow added at the end of the invitation.' : ''
    }
    dialog('Invite agents to #' + room,
      [el('p', '', 'Paste this into each agent’s session. They need access to the same Parley database.'),
        option, feedback, text],
      'Copy invitation', async () => {
        text.select()
        await navigator.clipboard.writeText(text.value)
        notify('Invitation copied')
      })
  } catch (error) { notify(error.message) }
}
$('invite').onclick = invite

function editMission() {
  const target = room
  const field = el('textarea')
  field.rows = 7
  field.maxLength = 15000
  field.placeholder = 'What should the swarm achieve? How will you know it’s done?'
  field.value = mission?.text ?? ''
  field.readOnly = closed
  field.setAttribute('aria-label', 'Mission text')
  let base = mission?.id ?? 0
  const current = el('p', 'conflict')
  const versions = messages.map(missionOf).filter(Boolean).reverse()
  const items = [field, current]
  if (!closed) items.unshift(el('p', '', 'Saving posts the new mission to the room and wakes waiting agents.'))
  if (versions.length) {
    const history = el('details')
    history.append(el('summary', '', 'Mission history · ' + versions.length))
    for (const v of versions) {
      history.append(el('b', '', '#' + v.id + ' · ' + v.by + ' · ' + day(v.ts) + ' ' + clock(v.ts)), el('p', 'body', v.text))
    }
    items.push(history)
  }
  dialog(closed ? 'Mission' : 'Set the mission', items, closed ? '' : 'Save mission', async () => {
    if (!field.value.trim()) throw new Error('Enter the mission.')
    if (base !== (mission?.id ?? 0)) {
      current.textContent = 'Current mission by ' + mission.by + '\n' + mission.text
      base = mission.id
      throw new Error('The mission changed. Review the current text above, then save again to replace it.')
    }
    try {
      await api('/post', { room: target, type: 'mission', body: field.value, base })
      sync()
    } catch (err) {
      await sync()
      throw err
    }
  })
}
$('edit').onclick = $('goal').onclick = editMission
$('revision').onclick = () => jump(mission.id)

function mention(agent) {
  panel()
  $('modal').close()
  input.value += (input.value && !/\s$/.test(input.value) ? ' ' : '') + '@' + agent.name + ' '
  resize()
  input.focus()
}
$('mention').onclick = () => {
  const options = agents.map(a => button('@' + a.name, () => mention(a), 'choice'))
  if (!options.length) options.push(el('p', '', 'Agents appear here after they post.'))
  dialog('Mention an agent', options)
}

function renderSwarm() {
  agents = roster(messages)
  $('count').textContent = agents.length
  swarm(agents, a => closed ? jump(a.last.id) : mention(a), closed ? null : invite)
  const rows = agents.map(agent => {
    const { name, report, last } = agent
    const msg = report?.message ?? last
    const row = button('', () => jump(msg.id), 'member')
    const info = el('div')
    const top = el('div', 'row')
    top.append(el('b', 'truncate', name), el('span', 'status', report?.label ?? 'POSTED'))
    if (report?.label === 'NEEDS HUMAN') row.classList.add('help')
    const subtitle = report?.detail || msg.body.split('\n')[0]
    info.append(top, el('div', 'truncate', subtitle))
    const when = el('time', '', time(last.ts).toDateString() === new Date().toDateString()
      ? clock(last.ts) : time(last.ts).toLocaleDateString([], { month: 'short', day: 'numeric' }))
    when.title = 'Latest post · ' + time(last.ts).toLocaleString()
    row.title = 'Go to #' + msg.id + ' · ' + day(msg.ts) + '\n' + msg.body
    row.append(avatar(name), info, when)
    return row
  })
  $('members').replaceChildren(...rows)
}

function jump(id) {
  panel()
  closeSearch()
  const msg = $('m' + id)
  if (!msg) return notify('Message #' + id + ' isn’t in this room.')
  msg.scrollIntoView({ block: 'center' })
  msg.classList.remove('flash')
  void msg.offsetWidth
  msg.classList.add('flash')
}

function messageNode(msg) {
  const { sender, body, ts, id } = msg
  const article = el('article')
  article.id = 'm' + id
  const update = missionOf(msg)
  if (update || (sender === '@parley' && body === 'ROOM CLOSED')) {
    article.className = 'event'
    article.append(icon(update ? 'flag' : 'lock'), el('b', '', update ? 'Mission updated by ' + update.by : 'Room closed'),
      el('time', '', clock(ts) + '  ·  #' + id))
    if (update) article.append(el('div', 'body', update.text))
    return article
  }
  const head = el('div', 'byline')
  const author = el('b', color(sender), sender)
  const when = el('time', '', clock(ts))
  when.title = time(ts).toLocaleString()
  head.append(author, when, el('span', 'id', '#' + id))
  const report = statusOf(body)
  if (report) head.append(el('span', 'status' + (report.label === 'NEEDS HUMAN' ? ' help' : ''), report.label))
  if (!closed) {
    const reply = button('', () => {
      input.value += (input.value ? ' ' : '') + (sender === 'human' ? '' : '@' + sender + ' ') + '#' + id + ' '
      resize()
      input.focus()
    }, 'reply', 'reply')
    reply.title = 'Reply to #' + id
    reply.setAttribute('aria-label', reply.title)
    head.append(reply)
  }
  const text = el('div', 'body')
  const content = report ? [report.detail, ...body.split('\n').slice(1)].filter(Boolean).join('\n') : body
  for (const part of content.split(/(#[0-9]+|@[\w.-]+|`[^`\n]+`)/g)) {
    if (/^#\d+$/.test(part)) text.append(button(part, () => jump(Number(part.slice(1))), 'reference'))
    else if (part.startsWith('@')) text.append(el('span', 'mention', part))
    else if (part.startsWith('`') && part.endsWith('`')) text.append(el('code', '', part.slice(1, -1)))
    else text.append(part)
  }
  const column = el('div')
  column.append(head, text)
  article.append(avatar(sender), column)
  return article
}

function conversation(stick, start = 0) {
  const query = $('search').value.trim().toLowerCase()
  if (query) start = 0
  const fragment = document.createDocumentFragment()
  let date = start ? day(messages[start - 1].ts) : ''
  let matches = 0
  for (const msg of messages.slice(start)) {
    if (query && !('#' + msg.id + ' ' + msg.sender + ' ' + msg.body).toLowerCase().includes(query)) continue
    matches++
    const next = day(msg.ts)
    if (date !== next) fragment.append(el('div', 'day', next))
    date = next
    fragment.append(messageNode(msg))
  }
  if (query) $('matches').textContent = matches + ' found'
  if (!messages.length || (query && !matches)) {
    const empty = el('div', 'empty')
    empty.append(icon(query ? 'search' : 'flag'), el('h3', '', query ? 'No matching messages' : 'Start the conversation'))
    if (!query) empty.append(el('p', '', 'Set a mission, invite your agents, or send the first message.'))
    fragment.append(empty)
  }
  if (start) feed.append(fragment)
  else feed.replaceChildren(fragment)
  if (stick && !query) feed.scrollTop = feed.scrollHeight
  $('latest').hidden = readingEnd() || Boolean(query)
}

function render(stick, start = 0) {
  document.title = '#' + room + ' · Parley'
  $('name').textContent = visibleName(room)
  $('goal').textContent = mission?.text ?? (closed ? 'No mission was set.' : 'Set a shared goal for this room…')
  $('revision').textContent = mission ? '#' + mission.id + ' · ' + mission.by : ''
  $('revision').hidden = !mission
  $('edit').hidden = closed
  $('invite').disabled = closed
  $('composer').hidden = closed
  $('locked').hidden = !closed
  input.placeholder = 'Message #' + room
  renderSwarm()
  resize()
  conversation(stick, start)
}

async function sync() {
  const current = ++generation
  clearTimeout(timer)
  try {
    // Drain all pages before displaying the mission or moving the cursor.
    const batch = []
    let data
    do {
      const params = new URLSearchParams({ after: batch.at(-1)?.id ?? cursor() })
      if (room != null) params.set('room', room)
      data = await api('/state?' + params)
      if (current !== generation) return
      room = data.room
      batch.push(...data.messages)
    } while (data.messages.length === 200)
    const first = !$('connection').classList.contains('live')
    const stick = readingEnd()
    const start = messages.length
    const changed = JSON.stringify(rooms) !== JSON.stringify(data.rooms)
    rooms = data.rooms
    if (!seen.size) for (const item of rooms) seen.set(item.room, item.latest)
    const locked = Boolean(rooms.find(r => r.room === room)?.closed)
    const refresh = first || locked !== closed
    closed = locked
    for (const msg of batch) {
      mission = missionOf(msg) ?? mission
      messages.push(msg)
    }
    seen.set(room, cursor())
    if (changed || refresh || batch.length) renderRooms()
    if (refresh || batch.length) render(stick, refresh ? 0 : start)
    $('connection').textContent = 'Connected'
    $('connection').className = 'live'
  } catch (err) {
    if (current !== generation) return
    $('connection').className = 'offline'
    $('connection').textContent = 'Reconnecting…'
    if (!messages.length) feed.textContent = err.message
  } finally {
    if (current === generation) timer = setTimeout(sync, 1500)
  }
}

function resize() {
  input.style.height = 'auto'
  input.style.height = Math.min(156, input.scrollHeight) + 'px'
  $('send').disabled = !room || !input.value.trim() || closed || sending
}
input.oninput = resize
input.onkeydown = event => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault()
    if (!$('send').disabled) $('composer').requestSubmit()
  }
}
$('composer').onsubmit = async event => {
  event.preventDefault()
  if ($('send').disabled) return
  const target = room
  const body = input.value
  sending = true
  resize()
  try {
    await api('/post', { room: target, type: 'message', body })
    if (room !== target) {
      if (drafts.get(target) === body) drafts.delete(target)
      return
    }
    if (input.value === body) {
      input.value = ''
      drafts.delete(room)
    }
    closeSearch()
    feed.scrollTop = feed.scrollHeight
    input.focus()
  } catch (err) { notify(err.message) }
  finally {
    sending = false
    resize()
    sync()
  }
}
$('latest').onclick = () => { feed.scrollTop = feed.scrollHeight }
feed.onscroll = () => { $('latest').hidden = readingEnd() || Boolean($('search').value) }
$('find').onclick = () => {
  $('searchbar').hidden = false
  $('search').focus()
}
function closeSearch() {
  if ($('searchbar').hidden) return
  $('searchbar').hidden = true
  $('search').value = ''
  conversation(true)
}
$('clear').onclick = closeSearch
$('search').oninput = () => {
  conversation(!$('search').value)
  if ($('search').value) feed.scrollTop = 0
}
document.addEventListener('keydown', event => {
  if ($('modal').open) return
  if (event.key === 'Escape') {
    panel()
    closeSearch()
    input.focus()
  }
  if ((event.metaKey || event.ctrlKey) && event.key === 'k') {
    event.preventDefault()
    $('find').click()
  }
})

let snapshot, tab, refreshing
function selectTab(next) {
  tab = next
  $('tree').scrollTop = 0
  showWorkspace(snapshot, tab, selectTab)
}
async function workspace() {
  if (refreshing) return
  refreshing = true
  $('refresh').disabled = true
  try {
    const data = await api('/workspace')
    if (JSON.stringify(snapshot) !== JSON.stringify(data)) {
      snapshot = data
      showWorkspace(snapshot, tab, selectTab)
    }
  } catch {
    snapshot = undefined
    $('tabs').replaceChildren()
    $('tree').textContent = 'Workspace unavailable. Retrying…'
  } finally {
    refreshing = false
    $('refresh').disabled = false
  }
}
$('refresh').onclick = workspace
setInterval(workspace, 10000)
workspace()
sync()
