-- Diary messages an admin marked as important. The text is a copy made when it was marked, so it stays readable
-- after the message leaves the newest page. Ids are text: they are larger than a JavaScript number.
CREATE TABLE diary_marks (
  channel_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  author     TEXT NOT NULL,
  text       TEXT NOT NULL,
  posted_at  INTEGER NOT NULL,
  marked_by  TEXT NOT NULL,
  marked_at  INTEGER NOT NULL,
  PRIMARY KEY (channel_id, message_id)
);

-- Notes an admin writes on the website about a diary. They are never sent to Discord.
CREATE TABLE diary_notes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_id TEXT NOT NULL,
  author     TEXT NOT NULL,
  text       TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX diary_notes_by_channel ON diary_notes(channel_id, created_at);
