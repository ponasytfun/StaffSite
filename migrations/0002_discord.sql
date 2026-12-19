-- Settings a founder fills in on the website: the ids (and names) of the main and the staff Discord server.
CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- The Discord account and diary channel of a staff member. Ids are text: they are larger than a JavaScript number.
ALTER TABLE accounts ADD COLUMN discord_id TEXT;
ALTER TABLE accounts ADD COLUMN discord_name TEXT;
ALTER TABLE accounts ADD COLUMN diary_channel_id TEXT;
CREATE UNIQUE INDEX accounts_by_discord ON accounts(discord_id) WHERE discord_id IS NOT NULL;
