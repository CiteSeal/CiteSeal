-- One workspace per server deployment.
CREATE TABLE members (
  id          text PRIMARY KEY,
  -- "<issuer>|<sub>" from the identity provider; null until the invited person first signs in.
  subject     text UNIQUE,
  email       text NOT NULL UNIQUE,          -- stored lower-case
  name        text NOT NULL DEFAULT '',
  role        text NOT NULL CHECK (role IN ('owner', 'reviewer', 'viewer')),
  created_at  text NOT NULL
);

CREATE TABLE projects (
  id          text PRIMARY KEY,
  name        text NOT NULL,
  description text NOT NULL DEFAULT '',
  created_by  text NOT NULL,
  created_at  text NOT NULL
);

CREATE TABLE project_members (
  project_id  text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  member_id   text NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  PRIMARY KEY (project_id, member_id)
);

-- A source is a provider folder, not one person's connection: each reviewer opens it with their own account.
CREATE TABLE sources (
  id          text PRIMARY KEY,
  project_id  text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  provider    text NOT NULL CHECK (provider IN ('dropbox', 'onedrive', 'box')),
  root        text,                           -- JSON CloudEntry, or null for the whole drive
  added_by    text NOT NULL,
  added_at    text NOT NULL
);

-- Append-only, hash-chained. ts and detail are stored as the exact text that was hashed,
-- so verification never depends on how the database re-serialises a timestamp or JSON value.
CREATE TABLE audit (
  seq             bigint PRIMARY KEY,
  ts              text NOT NULL,
  actor           text NOT NULL,
  project_id      text,
  action          text NOT NULL,
  detail          text NOT NULL,
  prev_hash       text NOT NULL,
  hash            text NOT NULL,
  -- Idempotency key for events submitted by a desktop client (offline queues retry).
  client_event_id text UNIQUE
);
CREATE INDEX audit_project ON audit (project_id, seq);

-- Single row holding the chain head; appends lock it so entries are strictly ordered.
CREATE TABLE audit_head (
  id    int PRIMARY KEY CHECK (id = 1),
  seq   bigint NOT NULL,
  hash  text NOT NULL
);
INSERT INTO audit_head (id, seq, hash) VALUES (1, 0, repeat('0', 64));

-- The log is append-only at the database level too.
CREATE FUNCTION audit_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit entries cannot be changed or removed';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER audit_no_update BEFORE UPDATE OR DELETE ON audit FOR EACH ROW EXECUTE FUNCTION audit_immutable();
