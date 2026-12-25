import { $, el, button, icon, avatar, avatarOf, icons, color, messageParts, missionOf, renameOf, replyOf, statusOf, roster, swarm, showWorkspace, withReply, guestOf, roleHistory } from './view.js'
import { digest, describe, markdown, markerOf } from './decisions.mjs'
import { showActivity } from './activity.js'

const token = location.hash.slice(1) || sessionStorage.getItem('key')
if (location.hash) {
  sessionStorage.setItem('key', token)
  history.replaceState(null, '', '/')
}
// Pasting another private link into this tab can be a fragment-only
// navigation. Start with a fresh identity, room list and set of drafts.
window.addEventListener('hashchange', () => {
  if (location.hash) location.reload()
})
for (const node of document.querySelectorAll('[data-icon]')) node.prepend(icon(node.dataset.icon))

async function api(path, body) {
  const response = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: 'Bearer ' + token },
    body: body && JSON.stringify(body)
  })
  const data = await response.json()
  if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status })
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

let dialogVersion = 0
function dialog(title, items, label, action) {
  const version = ++dialogVersion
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
      if (dialogVersion === version) $('modal').close()
    } catch (err) {
      if (dialogVersion === version) $('error').textContent = err.message
    } finally {
      if (dialogVersion === version) submit.disabled = false
    }
  }
  $('modal').showModal()
  $('content').querySelector('input,textarea,select,button')?.focus()
}
$('cancel').onclick = () => $('modal').close()

const drafts = new Map()
const byId = new Map()
let replyingTo
const seen = new Map()
let rooms = [], room, messages = [], agents = [], mission, launchDir
let viewer, guests = [], roles = new Map(), postRoles = new Map()
const isOwner = () => viewer?.role === 'owner'
const canManage = () => isOwner() || viewer?.role === 'admin'
const canChat = () => !closed && viewer?.role !== 'viewer'
const roleName = role => role[0].toUpperCase() + role.slice(1)
let closed = false, sending = false, generation = 0, timer
const feed = $('feed')
const input = $('message')
const time = ts => new Date(ts.replace(' ', 'T') + 'Z')
const clock = ts => time(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const day = ts => time(ts).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' })
const readingEnd = () => feed.scrollHeight - feed.scrollTop - feed.clientHeight < 48
const cursor = () => messages.at(-1)?.id ?? 0
const visibleName = name => name.trim() ? name : JSON.stringify(name)

// Keep handles in messages, replies and vote tallies. Labels are room-local.
const aliases = new Map()
const avatars = new Map()
function portrait(handle) {
  const node = avatar(roles.has(handle) ? 'human' : handle)
  const key = avatars.get(handle)
  if (icons.has(key)) {
    node.textContent = icons.get(key)
    node.classList.add('picture')
  }
  return node
}
function displayName(handle) {
  const alias = aliases.get(handle)
  if (!alias) return visibleName(handle)
  return handle === 'human' ? alias : alias + ' @' + handle
}

$('rename').onclick = () => {
  panel()
  const target = room
  const field = el('input')
  field.setAttribute('aria-label', 'Display name')
  field.maxLength = 24
  field.value = aliases.get(viewer.handle) ?? ''
  field.placeholder = viewer.handle
  field.oninput = () => { $('error').textContent = '' }
  const hint = el('p', '', 'Your name in this room. Start with a letter and use up to 24 ASCII letters, numbers, underscores or hyphens. Clear to reset.')
  const options = el('div', 'pictures')
  let selected = avatars.get(viewer.handle) ?? '-'
  for (const [key, emoji] of icons) {
    const option = button(emoji, () => choose(key))
    option.setAttribute('aria-label', key[0].toUpperCase() + key.slice(1))
    option.dataset.avatar = key
    options.append(option)
  }
  const reset = button('Use default avatar', () => choose('-'))
  function choose(key) {
    selected = key
    for (const option of options.children)
      option.setAttribute('aria-pressed', String(option.dataset.avatar === selected))
    reset.disabled = selected === '-'
  }
  choose(selected)
  dialog('Your profile', [hint, field, el('h2', '', 'Avatar'), options, reset], 'Save profile', async () => {
    const name = field.value.trim() || '-'
    field.readOnly = true
    options.inert = reset.inert = true
    try {
      if (name !== (aliases.get(viewer.handle) ?? '-')) await api('/rename', { room: target, name })
      if (selected !== (avatars.get(viewer.handle) ?? '-')) await api('/avatar', { room: target, avatar: selected })
    } finally {
      await sync()
      field.readOnly = false
      options.inert = reset.inert = false
    }
  })
}
$('me').onclick = () => $('rename').click()

const permissions = {
  participant: 'Can post, reply and choose their own name and icon.',
  viewer: 'Can read and download the room history only.',
  admin: 'Can post, reply, edit their profile, set the mission, close, archive or reopen the room, and invite or remove participants and viewers.'
}

function rolePicker(initial) {
  const select = el('select')
  select.setAttribute('aria-label', 'Room role')
  for (const role of Object.keys(permissions)) {
    if (role === 'admin' && !isOwner()) continue
    const option = el('option', '', roleName(role))
    option.value = role
    select.append(option)
  }
  select.value = initial
  const hint = el('p', '', permissions[initial])
  select.onchange = () => { hint.textContent = permissions[select.value] }
  return [select, hint]
}

function showPeople() {
  panel()
  const target = room
  const archived = rooms.find(r => r.room === target)?.archived
  const items = [el('p', '', 'Only the owner can approve decisions, start agents, view the workspace, change roles or restore a link. Admins can manage the mission and room.')]
  for (const [handle, role] of roles) {
    const row = el('div', 'row person')
    const active = guests.includes(handle)
    const self = viewer.handle === handle
    const note = self ? ' · you' : canManage() && !active && role !== 'owner' ? ' · No link on this server' : ''
    row.append(portrait(handle), el('b', '', displayName(handle)), el('small', '', roleName(role) + note))
    if (isOwner() && !self && !closed) {
      const change = button('Change role', () => {
        const [select, hint] = rolePicker(role)
        const tip = el('p', '', 'The change applies immediately to anyone with this person’s link.')
        dialog('Change role for ' + displayName(handle), [select, hint, tip], 'Save role', async () => {
          if (select.value !== role) await api('/role', { room: target, handle, role: select.value })
          await sync()
        })
      })
      change.setAttribute('aria-label', 'Change role for ' + handle)
      row.append(change)
    }
    if (active && (isOwner() || (canManage() && ['participant', 'viewer'].includes(role)))) {
      const revoke = button('Revoke', () => {
        const tip = el('p', '', 'This ends access for everyone using that link. Previous messages stay in the room.')
        dialog('Revoke access for ' + displayName(handle) + '?', [tip], 'Revoke link', async () => {
          await api('/revoke', { room: target, handle })
          await sync()
        })
      })
      revoke.setAttribute('aria-label', 'Revoke ' + handle)
      row.append(revoke)
    } else if (isOwner() && !self && !closed) {
      const replace = button('Reissue link', () => invitePerson(handle))
      replace.setAttribute('aria-label', 'Reissue link for ' + handle)
      row.append(replace)
    }
    items.push(row)
  }
  function invitePerson(previous) {
    const warning = el('p', 'conflict', 'Anyone with this link can read and download the full room history. Keep it private.')
    const tip = el('p', '', previous
      ? 'This replaces the previous link, even on another server. Only send it to the same person. They will act as ' + displayName(previous) + ' and keep that person’s history.'
      : 'The link works for this room until revoked or this server stops. Only the owner can approve decisions, start agents or view the workspace.')
    if (previous) {
      const role = roles.get(previous)
      const info = el('p', '', roleName(role) + ' · ' + permissions[role])
      dialog('Restore access for ' + previous + '?', [info, warning, tip], 'Reissue link', () => issue(previous))
    } else {
      const [select, hint] = rolePicker('participant')
      dialog('Invite to #' + target, [select, hint, warning, tip], 'Create private link', () => issue(undefined, select.value))
    }
  }
  async function issue(previous, role) {
    const version = dialogVersion
    const { handle, link } = await api('/invite', { room: target, handle: previous, role })
    sync()
    if (version !== dialogVersion || !$('modal')?.open) return
    const url = el('input')
    url.readOnly = true
    url.value = link
    url.setAttribute('aria-label', 'Private room link')
    url.onfocus = () => url.select()
    const access = 'For another device, use trusted encrypted forwarding with a link issued on a dedicated guest port. Never forward the main port.'
    const tip = el('p', '', 'Send this link privately to ' + displayName(handle) + '. It is shown only once. ' + access)
    dialog('Room link for #' + target, [tip, url], 'Copy room link', async () => {
      url.select()
      await navigator.clipboard.writeText(url.value)
      notify('Room link copied')
    })
    $('modal').addEventListener('close', () => { url.value = '' }, { once: true })
  }
  if (canManage() && !closed) {
    const create = button('Invite someone', () => invitePerson(), 'primary', 'invite')
    create.id = 'createLink'
    items.push(create)
  }
  const actions = el('div', 'row manage')
  function action(verb, text) {
    const label = verb + ' room'
    actions.append(button(label, () => {
      const base = cursor()
      dialog(verb + ' #' + target + '?', [el('p', '', text)], label, async () => {
        try {
          await api('/' + verb.toLowerCase(), { room: target, base })
        } finally {
          await sync()
        }
      })
    }, 'outline'))
  }
  if (canManage() && !closed) action('Close', 'Everyone will see read-only history. Waiting agents will be told to stop.')
  else if (canManage()) {
    if (!archived) action('Archive', 'Move this closed room into the archive. Its history stays readable.')
    action('Reopen', 'Posting will resume for people with writing access. Agents that stopped will need to rejoin.')
  }
  if (canManage()) items.push(actions)
  dialog('People in #' + room, items)
}
$('people').onclick = showPeople

function renderRooms() {
  const list = rooms.slice()
  for (const name of new Set([room, ...drafts.keys()])) {
    if (!list.some(item => item.room === name)) list.unshift({ room: name, latest: 0 })
  }
  const current = [], archived = []
  for (const item of list) {
    const name = item.room
    const link = button('', () => switchRoom(name), 'room')
    const state = item.archived ? 'Archived' : item.closed ? 'Closed' : ''
    link.title = visibleName(name) + (state ? ', ' + state.toLowerCase() : '')
    const label = el('span', 'roomLabel')
    label.append(el('span', 'truncate', visibleName(name)))
    if (state) label.append(el('span', 'roomState', state))
    link.append(item.closed ? icon('lock') : el('span', 'hash', '#'), label)
    const unread = name !== room && (seen.get(name) ?? 0) < item.latest
    link.setAttribute('aria-label', link.title + (unread ? ', unread messages' : ''))
    if (name === room) {
      link.setAttribute('aria-current', 'page')
      $('roomState').textContent = state
      $('roomState').hidden = !state
      if (state) $('lockMessage').textContent = 'Room ' + state.toLowerCase() + ' · History is read-only'
    }
    if (unread) link.append(el('span', 'unread'))
    if (name !== room && drafts.has(name)) link.append(icon('edit'))
    if (item.archived) archived.push(link)
    else current.push(link)
  }
  $('currentRooms').replaceChildren(...current)
  $('archivedRooms').replaceChildren(...archived)
  $('archiveLabel').textContent = 'Archived · ' + archived.length
  $('archive').hidden = !archived.length
  if (!archived.length) $('archive').open = false
}

function switchRoom(name) {
  panel()
  if (name === room) return
  if (room && (input.value || replyingTo)) drafts.set(room, { text: input.value, parent: replyingTo })
  else drafts.delete(room)
  generation++
  room = name
  messages = []
  byId.clear()
  aliases.clear()
  avatars.clear()
  mission = undefined
  closed = Boolean(rooms.find(item => item.room === room)?.closed)
  $('name').textContent = visibleName(room)
  $('search').value = ''
  $('searchbar').hidden = true
  input.value = drafts.get(name)?.text ?? ''
  setReply(drafts.get(name)?.parent)
  renderRooms()
  render(true)
  sync()
}

function roomForm(existing = false, includeWorkflow = false) {
  const base = existing ? cursor() : 0
  const field = el('input')
  if (existing) field.value = room
  field.placeholder = 'e.g. release-checks'
  field.setAttribute('aria-label', 'Room name')
  field.maxLength = 120
  const goal = el('textarea')
  goal.rows = 3
  goal.placeholder = 'What should the agents achieve?'
  goal.setAttribute('aria-label', 'Room mission')
  goal.maxLength = 15000
  const items = existing ? [] : [el('h2', '', 'Room name'), field, el('h2', '', 'Mission'), goal]
  const counts = el('div', 'row counts')
  function quantity(name) {
    const label = el('label', '', name)
    const count = el('input')
    count.type = 'number'
    count.min = '0'
    count.max = '6'
    count.value = '0'
    label.append(count)
    counts.append(label)
    return count
  }
  const claude = quantity('Claude')
  const codex = quantity('Codex')
  const options = el('div')
  function choice(description) {
    const label = el('label', 'row workflow')
    const check = el('input')
    check.type = 'checkbox'
    label.append(check, description)
    options.append(label)
    return check
  }
  const workflow = choice('Include guidance on TODOs, checks and pull requests')
  workflow.checked = includeWorkflow
  const warning = el('p', 'conflict')
  options.append(warning)
  const confirmed = choice('I approve starting these agents and any usage charges.')
  confirmed.onchange = () => { $('error').textContent = '' }
  if (launchDir) items.push(el('h2', '', 'Start up to six agents'), counts, options)
  else items.push(el('p', '', 'Invite agents by hand, or start the UI with --allow-agents to launch them here.'))

  const title = existing ? 'Start agents in #' + room : 'New room'
  dialog(title, items, 'Create room', async () => {
    const name = existing ? field.value : field.value.trim()
    if (!name) throw new Error('Enter a room name.')
    const total = Number(claude.value) + Number(codex.value)
    if (!claude.checkValidity() || !codex.checkValidity() || total > 6 || (existing && !total))
      throw new Error('Choose up to six agents.')
    if (total && !existing && !goal.value.trim()) throw new Error('Set a mission for your agents.')
    if (total && !confirmed.checked) throw new Error('Confirm the potential cost before starting agents.')
    const request = { room: name, goal: goal.value, base, claude: Number(claude.value),
      codex: Number(codex.value), confirmed: confirmed.checked, workflow: workflow.checked }
    confirmed.checked = false
    $('cancel').disabled = true
    $('modal').oncancel = event => event.preventDefault()
    try {
      const result = await api('/create', request)
      if (name === room) await sync()
      else switchRoom(name)
      if (total) notify(`${result.started} started · ${result.failed} failed. Check the room for updates.`)
    } finally {
      $('cancel').disabled = false
      $('modal').oncancel = null
    }
  })
  function update() {
    confirmed.checked = false
    $('error').textContent = ''
    const total = Number(claude.value) + Number(codex.value)
    options.hidden = !total
    warning.textContent = `Running ${total === 1 ? 'an agent' : total + ' agents'} in ${launchDir} can incur charges. Agents use the server’s accounts and permissions.` +
      (Number(codex.value) ? ' Codex also gets write access to the default Parley data directory when used.' : '')
    $('confirm').textContent = existing ? 'Start agents' : total ? 'Create and start agents' : 'Create room'
  }
  for (const control of [field, goal, claude, codex, workflow]) control.oninput = update
  update()
  field.onkeydown = event => { if (event.key === 'Enter') $('confirm').click() }
}
$('new').onclick = () => roomForm()
$('timeline').onclick = () => showActivity({ room, messages, displayName, portrait, jump, workspace: snapshot })

function decisionStatus(d) {
  if (d.reason === 'stalled') return 'No second agent has joined to vote.'
  const count = d.votes.agree.length + ' in favor · ' + d.votes.object.length + ' opposed'
  return d.reason === 'voting' ? 'Agents are still voting · ' + count : count
}

// The same actions work on the original post and in Catch up. Only a
// decision goes through /decide. Feedback is an ordinary threaded reply,
// independent of any draft or reply already open in the composer.
function responseButtons(item, decision, done = notify) {
  const target = room
  const parent = byId.get(item.id)
  const controls = el('div', 'row responses')
  const options = decision
    ? [['Approve', 'APPROVE', 'primary approve'], ['Decline', 'DECLINE', 'outline decline']]
    : [['Agree', 'I agree with this proposal.', 'outline agree'],
      ['Raise concerns', 'I have concerns about this proposal.', 'outline concerns']]
  for (const [label, choice, cls] of options) {
    const control = button(label, async event => {
      if (event.detail > 1) return
      const scope = controls.closest('#content') ?? controls
      const buttons = scope.querySelectorAll('button:enabled')
      for (const node of buttons) node.disabled = true
      let feedback
      try {
        const result = decision
          ? await api('/decide', { room: target, id: item.id, reason: item.reason, votes: item.votes, choice })
          : await api('/post', { room: target, type: 'message', proposal: item.id, body: withReply(choice, parent) })
        const action = decision ? (choice === 'APPROVE' ? 'Approved' : 'Declined') : 'Replied to'
        feedback = action + ' #' + item.id + ' · Posted as #' + result.id
      } catch (err) {
        feedback = err.status === 409 || err.status === 403
          ? (decision ? 'No decision recorded. ' : 'No reply posted. ') + err.message
          : 'Could not confirm your choice. Check the room before trying again.'
      }
      await sync()
      if (target === room) done(feedback)
      for (const node of buttons) node.disabled = false
    }, cls)
    control.setAttribute('aria-label', label + ' #' + item.id)
    controls.append(control)
  }
  return controls
}

// Catch up is a snapshot. The server checks the live decision again
// when a person answers, including changes from other sessions.
function showCatchup(outcome = '') {
  const target = room
  const report = digest(messages)
  const shared = report.people.length > 1
  const items = []
  const overview = el('section', 'overview')
  const top = el('div', 'row')
  const refresh = button('Refresh', async () => {
    refresh.disabled = true
    await sync()
    if (active()) showCatchup()
  }, '', 'refresh')
  top.append(el('small', '', report.last ? 'Through #' + report.last.id : 'No messages yet'), refresh)
  overview.append(top, el('p', '', report.summary.join(' ') || 'Set a mission or post a message to get started.'))
  items.push(overview)
  if (outcome) {
    const result = el('div', 'outcome', outcome)
    result.setAttribute('role', 'status')
    items.push(result)
  }
  const active = () => overview.isConnected && $('modal').open && target === room
  function visit(id) {
    $('modal').close()
    jump(id)
  }
  function link(id, title, detail) {
    const row = button('', () => visit(id), 'milestone')
    row.append(el('b', '', title), el('span', '', detail), el('small', '', '#' + id))
    return row
  }

  const cards = el('div', 'decisions')
  function answered(feedback) {
    if (active()) showCatchup(feedback)
    else notify(feedback)
  }

  if (report.pending.length) {
    items.push(el('h2', '', !isOwner() ? 'Waiting for the owner' : report.pending.length === 1 ? 'Your decision' : 'Your decisions · ' + report.pending.length), cards)
    for (const d of report.pending) {
      const card = el('section', 'decisionCard')
      const source = button('View #' + d.id, () => visit(d.id), 'source')
      const byline = el('div', 'row')
      byline.append(el('b', 'truncate ' + color(d.author), displayName(d.author)), source)
      const title = el('strong', '', d.title || 'Untitled decision')
      card.append(byline, title)
      const body = byId.get(d.id).body
      const lines = body.split('\n').slice(statusOf(body) ? 2 : 1).join('\n').trim()
      if (lines) {
        const reason = el('p', 'rationale', lines)
        if (lines.length > 250 || lines.split('\n').length > 4) {
          const details = el('details')
          details.append(el('summary', '', 'Read reasoning'), reason)
          card.append(details)
        } else card.append(reason)
      }
      card.append(el('small', '', decisionStatus(d)))
      cards.append(card)
      if (isOwner()) card.append(responseButtons(d, true, answered))
    }
    if (isOwner()) items.push(el('small', 'decisionHint', 'Each choice posts your answer to the room. It does not start agents.'))
  }
  if (report.asks.length) {
    items.push(el('h2', '', closed ? 'Requests in history' : 'Needs a reply'))
    for (const ask of report.asks)
      items.push(link(ask.id, displayName(ask.author), ask.title || 'Asked for help'))
  }
  for (const p of report.proposals.filter(p => !p.superseded)) {
    items.push(el('h2', '', 'Final review'))
    items.push(link(p.id, p.title || 'Untitled proposal', p.agreed ? 'All agents are satisfied' :
      [p.concerns.length && 'Concerns from ' + p.concerns.map(displayName).join(', '),
        p.owed.length && 'Waiting for ' + p.owed.map(displayName).join(', ')].filter(Boolean).join(' · ')))
    if (canChat()) items.push(el('small', 'decisionHint', 'Reply with feedback only. This grants no permission.'),
      responseButtons(p, false, answered))
  }

  function history(title, rows, render) {
    if (!rows.length) return
    const section = el('details', 'digestHistory')
    section.append(el('summary', '', title + ' · ' + rows.length))
    section.addEventListener('toggle', () => {
      section.append(...rows.slice().reverse().map(render))
    }, { once: true })
    items.push(section)
  }
  history('Decisions', report.decisions, d => {
    const state = shared && d.state === 'awaiting human' ? 'awaiting the owner' : d.state
    return link(d.id, d.title || 'Untitled decision', `${state} · ${d.agree.length} agree · ${d.object.length} opposed` +
      (d.state === 'open' && d.owed.length ? ' · waiting for ' + d.owed.map(displayName).join(', ') : ''))
  })
  history('Milestones', report.milestones, m =>
    link(m.id, describe({ ...m, who: displayName(m.who) }, shared), time(m.ts).toLocaleString()))
  const save = button('Download Markdown', () => {
    const a = el('a')
    a.download = 'parley-' + target.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 80) + '.md'
    a.href = URL.createObjectURL(new Blob([markdown(target, report)], { type: 'text/markdown' }))
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }, 'outline')
  dialog('Catch up on #' + target, [...items, save])
  $('modal').scrollTop = 0
}
$('catchup').onclick = () => showCatchup()

async function invite() {
  const target = room
  const version = ++dialogVersion
  try {
    const path = '/prompt?room=' + encodeURIComponent(target)
    const { prompt } = await api(path)
    if (version !== dialogVersion || target !== room || closed) return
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
        start.disabled = include.disabled = $('confirm').disabled = true
        $('error').textContent = ''
        try {
          extended = (await api(path + '&workflow=1')).prompt
        } catch {
          include.checked = false
          if (include.isConnected) $('error').textContent = 'Could not load the repository workflow.'
        } finally {
          if (include.isConnected) start.disabled = include.disabled = $('confirm').disabled = false
        }
      }
      text.value = include.checked ? extended : prompt
      feedback.textContent = include.checked ? 'Workflow added at the end of the invitation.' : ''
    }
    const start = button('Start local agents', () => {
      $('modal').close()
      roomForm(true, include.checked)
    }, 'outline')
    start.hidden = !launchDir || !cursor()
    dialog('Invite agents to #' + room,
      [el('p', '', 'Paste this into each agent’s session. They need access to the same Parley database.'),
        option, feedback, text, start],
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
  field.readOnly = closed || !canManage()
  field.setAttribute('aria-label', 'Mission text')
  let base = mission?.id ?? 0
  const current = el('p', 'conflict')
  const versions = messages.map(missionOf).filter(Boolean).reverse()
  const items = [field, current]
  if (!field.readOnly) items.unshift(el('p', '', 'Saving posts the new mission to the room and wakes waiting agents.'))
  if (versions.length) {
    const history = el('details')
    history.append(el('summary', '', 'Mission history · ' + versions.length))
    for (const v of versions) {
      history.append(el('b', '', '#' + v.id + ' · ' + displayName(v.by) + ' · ' + day(v.ts) + ' ' + clock(v.ts)), el('p', 'body', v.text))
    }
    items.push(history)
  }
  dialog(field.readOnly ? 'Mission' : 'Set the mission', items, field.readOnly ? '' : 'Save mission', async () => {
    if (!field.value.trim()) throw new Error('Enter the mission.')
    if (base !== (mission?.id ?? 0)) {
      current.textContent = 'Current mission by ' + displayName(mission.by) + '\n' + mission.text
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
  const options = agents.map(a => button(aliases.has(a.name) ? displayName(a.name) : '@' + a.name, () => mention(a), 'choice'))
  if (!options.length) options.push(el('p', '', 'Agents appear here after they post.'))
  dialog('Mention an agent', options)
}

function renderSwarm() {
  agents = roster(messages)
  $('count').textContent = agents.length
  swarm(agents, a => canChat() ? mention(a) : jump(a.last.id), isOwner() && !closed ? invite : null, displayName, portrait)
  const rows = agents.map(agent => {
    const { name, report, last } = agent
    const msg = report?.message ?? last
    const row = button('', () => jump(msg.id), 'member')
    const info = el('div')
    const top = el('div', 'row')
    top.append(el('b', 'truncate', displayName(name)), el('span', 'status', report?.label ?? 'POSTED'))
    if (report?.label === 'NEEDS HUMAN') row.classList.add('help')
    const subtitle = report?.detail || msg.body.split('\n')[0]
    info.append(top, el('div', 'truncate', subtitle))
    const when = el('time', '', time(last.ts).toDateString() === new Date().toDateString()
      ? clock(last.ts) : time(last.ts).toLocaleDateString([], { month: 'short', day: 'numeric' }))
    when.title = 'Latest post · ' + time(last.ts).toLocaleString()
    row.title = 'Go to #' + msg.id + ' · ' + day(msg.ts) + '\n' + msg.body
    row.append(portrait(name), info, when)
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
  msg.tabIndex = -1
  msg.focus({ preventScroll: true })
  msg.classList.remove('flash')
  void msg.offsetWidth
  msg.classList.add('flash')
}

function snippet(code, block) {
  const wrap = el('span', block ? 'snippet block' : 'snippet')
  const source = el('code', '', code)
  const copy = button('', async () => {
    try {
      await navigator.clipboard.writeText(code)
      notify('Code copied')
    } catch {
      window.getSelection()?.selectAllChildren(source)
      notify('Clipboard unavailable. Copy the selected code manually.')
    }
  }, 'copy', 'copy')
  copy.title = 'Copy code'
  copy.setAttribute('aria-label', copy.title)
  wrap.append(source, copy)
  return wrap
}

function messageBody(content) {
  const text = el('div', 'body')
  for (const part of messageParts(content)) {
    if (part.code !== undefined) {
      text.append(snippet(part.code, part.block))
      continue
    }
    for (const token of part.text.split(/(#[0-9]+|@[\w.-]+)/g)) {
      if (/^#\d+$/.test(token) && byId.has(Number(token.slice(1)))) {
        text.append(button(token, () => jump(Number(token.slice(1))), 'reference'))
      } else if (token.startsWith('@')) text.append(el('span', 'mention', token))
      else text.append(token)
    }
  }
  return text
}

const roomEvents = new Map([
  ['ROOM CLOSED', ['lock', 'Room closed']],
  ['ROOM ARCHIVED', ['folder', 'Room archived']],
  ['ROOM REOPENED', ['refresh', 'Room reopened']]
])

function quote(parent, preview = false) {
  const { sender, id, body } = parent
  const link = button('', () => jump(id), 'quote', 'reply')
  link.type = 'button'
  // Quote one message, even when its author was also replying.
  const content = replyOf(parent, byId, markerOf(body))?.body ?? body
  const excerpt = content.replace(/\s+/g, ' ').trim().slice(0, 140)
  if (preview) link.append('Replying to')
  link.append(el('b', 'truncate ' + color(sender), displayName(sender)),
    el('span', 'id', '#' + id), el('span', 'truncate', excerpt))
  link.title = 'Go to #' + id + ' by ' + displayName(sender)
  return link
}

function setReply(parent) {
  replyingTo = parent
  $('replying').hidden = !parent
  $('preview').replaceChildren(...(parent ? [quote(parent, true)] : []))
}
$('cancelReply').onclick = () => {
  setReply()
  input.focus()
}

function messageNode(msg) {
  const { sender, body, ts, id } = msg
  const article = el('article')
  article.id = 'm' + id
  const update = missionOf(msg)
  if (sender === '@parley') {
    article.className = 'event'
    const shared = roles.size > 1
    const profile = renameOf(msg, shared) ?? avatarOf(msg, shared) ?? guestOf(msg)
    const [symbol, label] = roomEvents.get(body) ?? (profile ? ['edit', profile.text]
      : ['flag', update ? 'Mission updated by ' + displayName(update.by) : body])
    article.append(icon(symbol), el('b', '', label),
      el('time', '', clock(ts) + '  ·  #' + id))
    if (update) article.append(messageBody(update.text))
    return article
  }
  const head = el('div', 'byline')
  const author = el('b', color(sender), displayName(sender))
  const when = el('time', '', clock(ts))
  when.title = time(ts).toLocaleString()
  head.append(author, when, el('span', 'id', '#' + id))
  const role = postRoles.get(id)
  if (role) head.append(el('span', 'status', roleName(role)))
  const report = !role && statusOf(body)
  if (report) head.append(el('span', 'status' + (report.label === 'NEEDS HUMAN' ? ' help' : ''), report.label))
  if (canChat()) {
    const reply = button('Reply', () => {
      const stick = readingEnd()
      setReply(msg)
      if (stick) feed.scrollTop = feed.scrollHeight
      input.focus()
    }, 'reply', 'reply')
    reply.title = 'Reply to #' + id
    reply.setAttribute('aria-label', reply.title)
    head.append(reply)
  }
  const reply = replyOf(msg, byId, markerOf(body))
  const content = reply?.body ?? body
  const column = el('div')
  column.append(head)
  if (reply) column.append(quote(reply.parent))
  // Blank lines inside a snippet are content.
  const text = report
    ? [report.detail, content.split('\n').slice(1).join('\n')].filter(Boolean).join('\n')
    : content
  column.append(messageBody(text))
  article.append(portrait(sender), column)
  return article
}

// New votes can change an earlier post. Update only the controls that
// changed, keeping focus and selected text in the rest of the feed.
let report = digest([])
function updateResponses() {
  const pending = new Map(report.pending.map(item => [item.id, item]))
  function show(id, status, action, label) {
    const column = $('m' + id)?.lastElementChild
    if (!column) return // Filtered out by search.
    const previous = column.querySelector('.response')
    const key = JSON.stringify([label, status, action?.votes])
    if (previous?.dataset.key === key) return
    const box = el('div', 'response')
    box.dataset.key = key
    box.append(el('strong', '', label), el('small', '', status))
    if (action) box.append(responseButtons(action, pending.has(id)))
    if (previous) previous.replaceWith(box)
    else column.append(box)
  }
  for (const d of report.decisions) {
    const request = pending.get(d.id)
    if (request) {
      show(d.id, decisionStatus(request), isOwner() && request,
        isOwner() ? 'Your decision' : 'Waiting for the owner')
    } else {
      const status = { carried: 'Agents agreed', rejected: 'Agents objected', approved: 'Approved',
        declined: 'Declined', lapsed: 'Previous mission', open: 'Agents voting', 'awaiting human': 'Unanswered' }
      show(d.id, status[d.state], null, 'Decision')
    }
  }
  for (const p of report.proposals) {
    const reply = canChat() && !p.superseded
    const state = p.superseded ? 'Replaced' : p.agreed ? 'All agents agree'
      : p.concerns.length ? 'Agents raised concerns' : 'Under review'
    show(p.id, reply ? 'Feedback only · No permission granted' : state, reply && p, reply ? 'Proposal · ' + state : 'Proposal')
  }
}

function conversation(stick, start = 0) {
  const query = $('search').value.trim().toLowerCase()
  if (query) start = 0
  const fragment = document.createDocumentFragment()
  let date = start ? day(messages[start - 1].ts) : ''
  let matches = 0
  for (const msg of messages.slice(start)) {
    if (query && !('#' + msg.id + ' ' + msg.sender + ' ' + msg.body + ' ' + (aliases.get(msg.sender) ?? '')).toLowerCase().includes(query)) continue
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
  updateResponses()
  if (stick && !query) feed.scrollTop = feed.scrollHeight
  $('latest').hidden = readingEnd() || Boolean(query)
}

function render(stick, start = 0) {
  const history = roleHistory(messages)
  roles = history.roles
  postRoles = history.byId
  document.title = '#' + room + ' · Parley'
  $('name').textContent = visibleName(room)
  $('goal').textContent = mission?.text ?? (closed || !canManage() ? 'No mission was set.' : 'Set a shared goal for this room…')
  $('revision').textContent = mission ? '#' + mission.id + ' · ' + displayName(mission.by) : ''
  $('myName').textContent = aliases.get(viewer.handle) ?? viewer.handle
  $('myRole').textContent = roleName(viewer.role) + (viewer.scoped ? ' · @' + viewer.handle : '')
  $('people').disabled = !messages.length
  report = digest(messages)
  const pending = report.pending.length
  $('catchup').textContent = pending ? 'Catch up · ' + pending : 'Catch up'
  $('catchup').classList.toggle('pending', pending > 0)
  $('rename').disabled = !canChat() || !messages.length
  $('me').disabled = $('rename').disabled
  $('me').replaceChildren(portrait(viewer.handle))
  $('revision').hidden = !mission
  $('edit').hidden = closed || !canManage()
  $('invite').disabled = closed
  $('composer').hidden = !canChat()
  if (!start && replyingTo) setReply(replyingTo)
  $('locked').hidden = canChat()
  if (!closed && !canChat()) $('lockMessage').textContent = 'Viewer · This room is read-only for you'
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
    launchDir = data.launchDir
    const roleChanged = viewer && viewer.role !== data.viewer.role
    viewer = data.viewer
    if (roleChanged) {
      dialogVersion++
      $('modal').close()
      notify('Your room role changed to ' + roleName(viewer.role))
    }
    guests = data.guests ?? []
    document.body.classList.toggle('owner', isOwner())
    document.body.classList.toggle('scoped', Boolean(viewer.scoped))
    if (first) workspace()
    if (!seen.size) for (const item of rooms) seen.set(item.room, item.latest)
    const locked = Boolean(rooms.find(r => r.room === room)?.closed)
    let refresh = first || roleChanged || locked !== closed
    closed = locked
    for (const msg of batch) {
      const picture = avatarOf(msg)
      if (picture) {
        if (picture.key === '-') avatars.delete(picture.handle)
        else avatars.set(picture.handle, picture.key)
        refresh = true
      }
      const rename = renameOf(msg)
      if (rename) {
        if (rename.name === '-') aliases.delete(rename.handle)
        else aliases.set(rename.handle, rename.name)
        refresh = true
      }
      if (guestOf(msg) && roles.size === 1) refresh = true
      mission = missionOf(msg) ?? mission
      messages.push(msg)
      byId.set(msg.id, msg)
    }
    seen.set(room, cursor())
    if (changed || refresh || batch.length) renderRooms()
    if (refresh || batch.length) render(stick, refresh ? 0 : start)
    $('connection').textContent = 'Connected'
    $('connection').className = 'live'
  } catch (err) {
    if (current !== generation) return
    if (err.status === 403) {
      generation++
      dialogVersion++
      clearTimeout(noticeTimer)
      sessionStorage.removeItem('key')
      document.title = 'Parley'
      const expired = el('p', '', 'Access ended. Open a current private link to return to Parley.')
      expired.id = 'expired'
      document.body.replaceChildren(expired)
      return
    }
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
  $('send').disabled = !room || !input.value.trim() || !canChat() || sending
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
  const text = input.value
  const parent = replyingTo
  const body = parent ? withReply(text, parent, markerOf(text)) : text
  sending = true
  resize()
  try {
    await api('/post', { room: target, type: 'message', body })
    if (room !== target) {
      const draft = drafts.get(target)
      if (draft?.text === text && draft.parent === parent) drafts.delete(target)
      return
    }
    if (input.value === text && replyingTo === parent) {
      input.value = ''
      setReply()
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
  if ($('expired') || $('modal').open || $('activity').open) return
  if (event.key === 'Escape') {
    if (document.activeElement === input && replyingTo) setReply()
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
  if (!isOwner() || refreshing || !$('workspace')) return
  refreshing = true
  $('refresh').disabled = true
  try {
    const data = await api('/workspace')
    if (!$('workspace')) return
    if (JSON.stringify(snapshot) !== JSON.stringify(data)) {
      snapshot = data
      showWorkspace(snapshot, tab, selectTab)
    }
  } catch {
    if (!$('workspace')) return
    snapshot = undefined
    $('tabs').replaceChildren()
    $('tree').textContent = 'Workspace unavailable. Retrying…'
  } finally {
    refreshing = false
    if ($('refresh')) $('refresh').disabled = false
  }
}
$('refresh').onclick = workspace
setInterval(workspace, 10000)
sync()
