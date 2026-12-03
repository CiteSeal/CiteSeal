-- One AI provider setup per workspace (the model, its address and its API key), shared by the
-- workspace's owners and reviewers. The server holds it encrypted and never the key that opens it:
-- that key is wrapped for each writer's computer, as a shared session's key is.
--
-- An offer is a setup proposed from outside the workspace (CiteSeal staff, on CiteSeal Cloud). It is
-- encrypted with a key of its own, wrapped for the owners' computers without a signature, since its
-- sender has no computer in the workspace. An owner's app never runs an offer: accepting one makes a
-- new workspace key on the owner's computer and stores the setup again, signed by that computer.

CREATE TABLE workspace_provider (
  team_id         text PRIMARY KEY,
  config          text NOT NULL,            -- the setup, encrypted with the provider key of `key_epoch`
  config_version  integer NOT NULL DEFAULT 1,
  key_epoch       integer NOT NULL,
  rekey_needed_at text,                     -- set when a computer that held the key lost access
  updated_by      text NOT NULL,            -- member id
  updated_at      text NOT NULL
);

CREATE TABLE workspace_provider_keys (
  team_id    text NOT NULL,
  device_id  text NOT NULL,
  epoch      integer NOT NULL,
  wrapped    text NOT NULL,
  wrapped_by text NOT NULL,                 -- device id of the computer that wrapped and signed it
  sig        text NOT NULL,
  created_at text NOT NULL,
  PRIMARY KEY (team_id, device_id),
  FOREIGN KEY (team_id) REFERENCES workspace_provider(team_id) ON DELETE CASCADE,
  FOREIGN KEY (team_id, device_id) REFERENCES devices(team_id, id) ON DELETE CASCADE
);

CREATE TABLE workspace_provider_offers (
  team_id    text NOT NULL,
  id         text NOT NULL,
  config     text NOT NULL,                 -- the setup, encrypted with the offer's own key
  created_by text NOT NULL,                 -- who made it, in words (a staff member's email)
  created_at text NOT NULL,
  PRIMARY KEY (team_id, id)
);

CREATE TABLE workspace_provider_offer_keys (
  team_id   text NOT NULL,
  offer_id  text NOT NULL,
  device_id text NOT NULL,
  wrapped   text NOT NULL,                  -- unsigned: whoever made the offer has no computer here
  PRIMARY KEY (team_id, offer_id, device_id),
  FOREIGN KEY (team_id, offer_id) REFERENCES workspace_provider_offers(team_id, id) ON DELETE CASCADE,
  FOREIGN KEY (team_id, device_id) REFERENCES devices(team_id, id) ON DELETE CASCADE
);
