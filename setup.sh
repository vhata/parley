#!/usr/bin/env bash
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DB_DIR="$HOME/.local/share/parley"
DB="$DB_DIR/parley.db"

mkdir -p "$DB_DIR" "$HOME/bin"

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
ln -sfn "$REPO_DIR/parley" "$HOME/bin/parley"

echo "parley ready."
echo "  DB:   $DB"
echo "  Link: $HOME/bin/parley -> $REPO_DIR/parley"
if [[ ":$PATH:" != *":$HOME/bin:"* ]]; then
  echo "  Note: \$HOME/bin is not currently on your PATH."
fi
