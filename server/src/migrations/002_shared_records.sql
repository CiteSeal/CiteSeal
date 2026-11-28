-- Chain-of-custody records. The file bytes stay on the acquiring computer; what is shared is
-- who acquired which version of which file, and the hash they got.
CREATE TABLE evidence (
  id                     text PRIMARY KEY,
  project_id             text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  source_id              text NOT NULL,
  provider               text NOT NULL,
  file_ref               text NOT NULL,
  name                   text NOT NULL,
  path                   text NOT NULL,
  version                text,
  size                   bigint NOT NULL,
  sha256                 text NOT NULL,
  provider_hash          text,              -- JSON {algo, value}
  provider_hash_verified boolean,
  modified_at            text,
  acquired_at            text NOT NULL,
  acquired_by            text NOT NULL,     -- member id, from the sign-in
  via_agent              boolean NOT NULL,
  device                 text NOT NULL
);
CREATE INDEX evidence_project ON evidence (project_id, acquired_at);
CREATE INDEX evidence_file ON evidence (project_id, source_id, file_ref, version);

CREATE TABLE findings (
  id           text PRIMARY KEY,
  project_id   text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  chat_id      text NOT NULL,
  title        text NOT NULL,
  summary      text NOT NULL,
  severity     text NOT NULL CHECK (severity IN ('info', 'low', 'medium', 'high')),
  citations    text NOT NULL,               -- JSON array
  status       text NOT NULL CHECK (status IN ('proposed', 'confirmed', 'rejected')),
  created_at   text NOT NULL,
  proposed_by  text NOT NULL,               -- model label
  created_by   text NOT NULL,               -- member whose review produced it
  reviewed_by  text,
  reviewed_at  text
);
CREATE INDEX findings_project ON findings (project_id, created_at);

-- A review conversation. Only the member who started it can add to it; teammates read it.
CREATE TABLE chats (
  id           text PRIMARY KEY,
  project_id   text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title        text NOT NULL,
  created_at   text NOT NULL,
  created_by   text NOT NULL,
  model_label  text NOT NULL,
  turns        text NOT NULL,               -- JSON array
  updated_at   text NOT NULL
);
CREATE INDEX chats_project ON chats (project_id, created_at);
