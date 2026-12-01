-- Every row now names its workspace (team), and ids that a computer chooses or derives (its own
-- device id, project ids, conversation ids, queued message ids) are unique within a workspace
-- instead of across the whole database. This is the shape the hosted service has always had; with
-- it, both run the same routes and the same SQL. A server you run yourself still has one workspace.
--
-- Nothing a desktop sees changes: no id, no entry, no hash. Lock tokens are kept as hashes from
-- here on, so locks held at the moment of the upgrade are dropped and their holders ask again.

-- ---------- 1. the workspace on every row ----------

ALTER TABLE devices ADD COLUMN team_id text;
UPDATE devices d SET team_id = m.team_id FROM members m WHERE m.id = d.member_id;
ALTER TABLE devices ALTER COLUMN team_id SET NOT NULL;

ALTER TABLE project_members ADD COLUMN team_id text;
UPDATE project_members x SET team_id = p.team_id FROM projects p WHERE p.id = x.project_id;
ALTER TABLE project_members ALTER COLUMN team_id SET NOT NULL;

ALTER TABLE project_keys ADD COLUMN team_id text;
UPDATE project_keys x SET team_id = p.team_id FROM projects p WHERE p.id = x.project_id;
ALTER TABLE project_keys ALTER COLUMN team_id SET NOT NULL;

-- Entries cannot be updated; filling in the new column is the one exception, made here and nowhere else.
ALTER TABLE entries ADD COLUMN team_id text;
ALTER TABLE entries DISABLE TRIGGER entries_no_update;
UPDATE entries x SET team_id = p.team_id FROM projects p WHERE p.id = x.project_id;
ALTER TABLE entries ENABLE TRIGGER entries_no_update;
ALTER TABLE entries ALTER COLUMN team_id SET NOT NULL;

ALTER TABLE chats ADD COLUMN team_id text;
UPDATE chats x SET team_id = p.team_id FROM projects p WHERE p.id = x.project_id;
ALTER TABLE chats ALTER COLUMN team_id SET NOT NULL;

ALTER TABLE chat_keys ADD COLUMN team_id text;
UPDATE chat_keys x SET team_id = c.team_id FROM chats c WHERE c.id = x.chat_id;
ALTER TABLE chat_keys ALTER COLUMN team_id SET NOT NULL;

ALTER TABLE chat_queue ADD COLUMN team_id text;
UPDATE chat_queue x SET team_id = c.team_id FROM chats c WHERE c.id = x.chat_id;
ALTER TABLE chat_queue ALTER COLUMN team_id SET NOT NULL;

-- ---------- 2. locks: only the hash of a token is kept ----------

-- What was taken under a lock goes back in the queue, waiting from now.
UPDATE chat_queue SET state = 'queued', taken_token = NULL, taken_at = NULL WHERE state = 'taken';
ALTER TABLE chat_queue RENAME COLUMN taken_token TO taken_by;   -- hash of the lock token it was taken under

DROP TABLE chat_locks;
CREATE TABLE chat_locks (
  team_id      text NOT NULL,
  chat_id      text NOT NULL,
  member_id    text NOT NULL,
  device_id    text NOT NULL,
  token_sha256 text NOT NULL,
  acquired_at  text NOT NULL,
  expires_at   text NOT NULL,
  PRIMARY KEY (team_id, chat_id)
);

-- ---------- 3. the old keys go: references first, then what they pointed at ----------

ALTER TABLE chat_keys       DROP CONSTRAINT chat_keys_chat_id_fkey,
                            DROP CONSTRAINT chat_keys_device_id_fkey,
                            DROP CONSTRAINT chat_keys_pkey;
ALTER TABLE chat_queue      DROP CONSTRAINT chat_queue_chat_id_fkey,
                            DROP CONSTRAINT chat_queue_pkey;
ALTER TABLE chats           DROP CONSTRAINT chats_project_id_fkey,
                            DROP CONSTRAINT chats_pkey;
ALTER TABLE entries         DROP CONSTRAINT entries_project_id_fkey,
                            DROP CONSTRAINT entries_project_id_id_key,
                            DROP CONSTRAINT entries_pkey;
ALTER TABLE project_keys    DROP CONSTRAINT project_keys_project_id_fkey,
                            DROP CONSTRAINT project_keys_device_id_fkey,
                            DROP CONSTRAINT project_keys_pkey;
ALTER TABLE project_members DROP CONSTRAINT project_members_project_id_fkey,
                            DROP CONSTRAINT project_members_member_id_fkey,
                            DROP CONSTRAINT project_members_pkey;
ALTER TABLE projects        DROP CONSTRAINT projects_pkey;
ALTER TABLE devices         DROP CONSTRAINT devices_member_id_fkey,
                            DROP CONSTRAINT devices_pkey;
ALTER TABLE members         DROP CONSTRAINT members_subject_key;
DROP INDEX devices_member;
DROP INDEX chats_project;
DROP INDEX chat_queue_open;

-- ---------- 4. the new keys, each starting with the workspace ----------

ALTER TABLE members ADD CONSTRAINT members_team_id_id_key UNIQUE (team_id, id),
                    ADD CONSTRAINT members_team_id_subject_key UNIQUE (team_id, subject);

ALTER TABLE devices ADD PRIMARY KEY (team_id, id),
                    ADD FOREIGN KEY (team_id, member_id) REFERENCES members(team_id, id) ON DELETE CASCADE;
CREATE INDEX devices_member ON devices (team_id, member_id);

ALTER TABLE projects ADD PRIMARY KEY (team_id, id);

ALTER TABLE project_members ADD PRIMARY KEY (team_id, project_id, member_id),
                            ADD FOREIGN KEY (team_id, project_id) REFERENCES projects(team_id, id) ON DELETE CASCADE,
                            ADD FOREIGN KEY (team_id, member_id) REFERENCES members(team_id, id) ON DELETE CASCADE;

ALTER TABLE project_keys ADD PRIMARY KEY (team_id, project_id, device_id),
                         ADD FOREIGN KEY (team_id, project_id) REFERENCES projects(team_id, id) ON DELETE CASCADE,
                         ADD FOREIGN KEY (team_id, device_id) REFERENCES devices(team_id, id) ON DELETE CASCADE;

ALTER TABLE entries ADD PRIMARY KEY (team_id, project_id, seq),
                    ADD UNIQUE (team_id, project_id, id),
                    ADD FOREIGN KEY (team_id, project_id) REFERENCES projects(team_id, id) ON DELETE CASCADE;

ALTER TABLE chats ADD PRIMARY KEY (team_id, id),
                  ADD FOREIGN KEY (team_id, project_id) REFERENCES projects(team_id, id) ON DELETE CASCADE;
CREATE INDEX chats_project ON chats (team_id, project_id, updated_at);

ALTER TABLE chat_keys ADD PRIMARY KEY (team_id, chat_id, device_id),
                      ADD FOREIGN KEY (team_id, chat_id) REFERENCES chats(team_id, id) ON DELETE CASCADE,
                      ADD FOREIGN KEY (team_id, device_id) REFERENCES devices(team_id, id) ON DELETE CASCADE;

ALTER TABLE chat_locks ADD FOREIGN KEY (team_id, chat_id) REFERENCES chats(team_id, id) ON DELETE CASCADE;

ALTER TABLE chat_queue ADD PRIMARY KEY (team_id, id),
                       ADD FOREIGN KEY (team_id, chat_id) REFERENCES chats(team_id, id) ON DELETE CASCADE;
CREATE INDEX chat_queue_order ON chat_queue (team_id, chat_id, seq) WHERE state <> 'done';
