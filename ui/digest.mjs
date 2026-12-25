// Prints a room's digest as Markdown for `parley digest ROOM`.
import { DatabaseSync } from 'node:sqlite'
import { digest, markdown } from './decisions.mjs'

const room = process.argv[2]
const db = new DatabaseSync(process.env.PARLEY_DB, { readOnly: true })
db.exec('PRAGMA busy_timeout = 3000')
const messages = db.prepare('SELECT id, sender, body, ts FROM msgs WHERE room = ? ORDER BY id').all(room)
db.close()
process.stdout.write(markdown(room, digest(messages)))
