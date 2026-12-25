// Walk the owner through the same pending requests as Catch up.
import { createInterface } from 'node:readline/promises'
import { stdin, stdout } from 'node:process'
import { digest } from './decisions.mjs'
import { InputError, openRooms } from './room.mjs'

// Quote each line of the original request. A pasted control sequence must
// never redraw the request or the prompt in the owner's terminal.
const printable = text => text.replace(/[\p{Cc}\p{Bidi_Control}]/gu,
  ch => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'))

async function review(rooms, room) {
  const messages = rooms.allMessages(room)
  const { pending, state } = digest(messages)
  if (state !== 'open') return console.log(`Room ${printable(room)} is ${state}.`)
  if (!pending.length) return console.log(`No pending decisions in ${printable(room)}.`)

  const original = new Map(messages.map(m => [m.id, m.body]))
  const terminal = createInterface({ input: stdin, output: stdout })
  const quit = new AbortController()
  terminal.once('close', () => quit.abort())
  try {
    console.log(`Decisions in ${printable(room)}. Approving or declining posts your answer as human.`)
    // Keep the original list. A new request can wait for the next run.
    for (const { id, author, votes, reason } of pending) {
      console.log(`\n#${id} from ${printable(author)}`)
      for (const line of original.get(id).split('\n')) console.log('  | ' + printable(line))
      console.log(`Agree: ${printable(votes.agree.join(', ')) || 'nobody'}. Object: ${printable(votes.object.join(', ')) || 'nobody'}.`)
      if (reason === 'voting') console.log('Agents are still voting.')
      for (;;) {
        const answer = await terminal.question('[a] approve, [d] decline, [Enter] skip, [q] quit: ', { signal: quit.signal })
        const key = answer.trim().toLowerCase()
        if (key === 'q') return
        if (!key) break
        if (key !== 'a' && key !== 'd') continue
        rooms.decide({ room, id, reason, votes, choice: key === 'a' ? 'APPROVE' : 'DECLINE' })
        console.log(`${key === 'a' ? 'Approved' : 'Declined'} #${id}.`)
        break
      }
    }
  } catch (error) {
    if (error instanceof InputError) {
      console.error('That decision is no longer pending as shown. Run parley decide again to review the latest requests.')
      process.exitCode = 1
    } else if (!quit.signal.aborted) throw error
  } finally {
    terminal.close()
  }
}

if (!stdin.isTTY || !stdout.isTTY) {
  console.error('Run parley decide in an interactive terminal. Use parley digest for a report.')
  process.exitCode = 1
} else {
  const rooms = openRooms(process.env.PARLEY_DB)
  try {
    await review(rooms, process.argv[2])
  } finally {
    rooms.close()
  }
}
