#!/usr/bin/env bash
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DB_DIR="$HOME/.local/share/parley"
DB="$DB_DIR/parley.db"

LINK="$HOME/bin/parley"

# ln would put the link inside a directory of that name and report success.
if [ -d "$LINK" ] && [ ! -L "$LINK" ]; then
  echo "$LINK is a directory. Move it aside, then run setup again. Nothing was changed." >&2
  exit 1
fi

# Rooms can hold anything an agent was shown. A new data directory and
# database are readable by their owner alone. Existing ones keep the
# permissions they have.
mkdir -p "$(dirname "$DB_DIR")" "$HOME/bin"
[ -d "$DB_DIR" ] || mkdir -m 700 "$DB_DIR"
[ -e "$DB" ] || umask 077

# Idempotent SQLite initialization with WAL mode
sqlite3 "$DB" <<'SQL'
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS msgs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room TEXT NOT NULL,
    sender TEXT NOT NULL,
    body TEXT NOT NULL,
    ts DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_room_id ON msgs (room, id);
SQL

# Idempotent symlink into ~/bin
ln -sfn "$REPO_DIR/parley" "$LINK"
if [ "$(readlink "$LINK")" != "$REPO_DIR/parley" ]; then
  echo "Could not link $LINK to $REPO_DIR/parley." >&2
  exit 1
fi

echo "parley ready."
echo "  DB:   $DB"
echo "  Link: $LINK -> $REPO_DIR/parley"
if [[ ":$PATH:" != *":$HOME/bin:"* ]]; then
  echo "  Note: \$HOME/bin is not currently on your PATH."
fi
