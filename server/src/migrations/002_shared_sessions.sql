-- Shared sessions: a conversation more than one member can write in, one turn at a time.
--
-- The model never runs here. It runs in the app of whoever holds the session's lock, which saves
-- the conversation after every step, so a run that stops (the app closed, the computer slept) is
-- taken up again by the next holder. Everything with content in it is encrypted: messages and the
-- conversation with the project key, the session's settings with a key of its own that only the
-- project's writers (owners and reviewers) hold.

ALTER TABLE chats ADD COLUMN shared boolean NOT NULL DEFAULT false;
-- Bumped by every save, so a save made from an older copy is refused instead of overwriting a newer one.
ALTER TABLE chats ADD COLUMN version integer NOT NULL DEFAULT 0;
-- The session's model settings, including the provider's API key and the cloud storage connection,
-- encrypted with the session key.
ALTER TABLE chats ADD COLUMN config text;
ALTER TABLE chats ADD COLUMN config_version integer NOT NULL DEFAULT 0;
-- Which session key the config is encrypted with. A new one is made when a writer loses access.
ALTER TABLE chats ADD COLUMN key_epoch integer NOT NULL DEFAULT 0;
-- Set when someone who held the session key lost write access: a writer should make a new key.
ALTER TABLE chats ADD COLUMN rekey_needed_at text;

-- The session key, wrapped for one computer of a writer, by a computer that already had it.
CREATE TABLE chat_keys (
  chat_id    text NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  device_id  text NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  epoch      integer NOT NULL,
  wrapped    text NOT NULL,
  wrapped_by text NOT NULL,             -- device id
  sig        text NOT NULL,             -- wrapped_by's signature over ("chat:" || chat, device, wrapped)
  created_at text NOT NULL,
  PRIMARY KEY (chat_id, device_id)
);

-- Who may run the session's model right now. At most one row per session; a row whose lease has
-- run out counts as no lock, and is cleared by the next request that reads it.
CREATE TABLE chat_locks (
  chat_id     text PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
  member_id   text NOT NULL,
  device_id   text NOT NULL,
  token       text NOT NULL,
  acquired_at text NOT NULL,
  expires_at  text NOT NULL
);

-- Messages waiting for the model, in the order they arrived. Encrypted with the project key.
CREATE TABLE chat_queue (
  id          text PRIMARY KEY,               -- may be chosen by the app, so a message sent twice is kept once
  chat_id     text NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  seq         bigserial NOT NULL,
  member_id   text NOT NULL,
  device_id   text NOT NULL,
  body        text NOT NULL,
  state       text NOT NULL CHECK (state IN ('queued', 'taken', 'done')),
  taken_token text,
  created_at  text NOT NULL,
  -- When it last started waiting: when it was sent, or when it went back in the queue (the moment a
  -- lease ended or the lock was given up). The 30-second rule for running someone else's message counts from here.
  queued_at   text NOT NULL,
  taken_at    text,
  done_at     text
);
CREATE INDEX chat_queue_open ON chat_queue (chat_id, seq) WHERE state <> 'done';
