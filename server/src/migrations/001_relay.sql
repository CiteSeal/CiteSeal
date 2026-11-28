-- The server is a relay for encrypted project logs and conversations. It knows who the accounts
-- are, which computers they use, who is in which project, and the order entries arrived in. It
-- holds no key that can read a log entry or a conversation.

CREATE TABLE teams (
  id         text PRIMARY KEY,
  name       text NOT NULL,
  created_at text NOT NULL
);

CREATE TABLE members (
  id         text PRIMARY KEY,
  team_id    text NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  name       text NOT NULL,
  email      text,                      -- only used to match a single sign-on account
  role       text NOT NULL CHECK (role IN ('owner', 'reviewer', 'viewer')),
  subject    text UNIQUE,               -- "<issuer>|<sub>" once they have signed in through SSO
  created_at text NOT NULL
);
CREATE UNIQUE INDEX members_team_email ON members (team_id, lower(email)) WHERE email IS NOT NULL;

-- A computer a member uses. Its id is derived from its public keys.
CREATE TABLE devices (
  id         text PRIMARY KEY,
  member_id  text NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  sign_pub   text NOT NULL,
  dh_pub     text NOT NULL,
  created_at text NOT NULL
);
CREATE INDEX devices_member ON devices (member_id);

-- One-time links that let a computer join as a member. Only the hash of the token is kept.
CREATE TABLE invites (
  token_sha256 text PRIMARY KEY,
  member_id    text NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  created_by   text,
  created_at   text NOT NULL,
  expires_at   text NOT NULL,
  used_at      text
);

CREATE TABLE projects (
  id         text PRIMARY KEY,
  team_id    text NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  created_by text NOT NULL,
  created_at text NOT NULL
);

CREATE TABLE project_members (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  member_id  text NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  PRIMARY KEY (project_id, member_id)
);

-- The project key, encrypted to one computer's public key by a computer that already had it.
CREATE TABLE project_keys (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  device_id  text NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  wrapped    text NOT NULL,
  wrapped_by text NOT NULL,             -- device id
  sig        text NOT NULL,             -- wrapped_by's signature over (project, device, wrapped)
  created_at text NOT NULL,
  PRIMARY KEY (project_id, device_id)
);

-- A project's log: audit entries, encrypted. Append-only and hash-chained in arrival order.
CREATE TABLE entries (
  project_id  text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  seq         bigint NOT NULL,
  id          text NOT NULL,
  device_id   text NOT NULL,
  member_id   text NOT NULL,
  ciphertext  text NOT NULL,
  sig         text NOT NULL,            -- the authoring computer's signature
  received_at text NOT NULL,
  prev_hash   text NOT NULL,
  hash        text NOT NULL,
  PRIMARY KEY (project_id, seq),
  UNIQUE (project_id, id)
);

CREATE FUNCTION entries_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'log entries cannot be changed';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER entries_no_update BEFORE UPDATE ON entries FOR EACH ROW EXECUTE FUNCTION entries_immutable();

-- Conversations, encrypted. "head" is the small part needed to list them (title, dates).
CREATE TABLE chats (
  id         text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  member_id  text NOT NULL,
  head       text NOT NULL,
  body       text NOT NULL,
  updated_at text NOT NULL
);
CREATE INDEX chats_project ON chats (project_id, updated_at);

-- What the server itself did: who was invited, who joined, who was added to which project.
-- Account housekeeping only; nothing from inside a project.
CREATE TABLE server_log (
  seq     bigserial PRIMARY KEY,
  team_id text NOT NULL,
  at      text NOT NULL,
  actor   text NOT NULL,
  action  text NOT NULL,
  detail  text NOT NULL
);
