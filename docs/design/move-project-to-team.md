# Moving a local project into a team workspace

Status: desktop side built (`src/main/move.ts`, `src/renderer/src/Move.tsx`, self-hosted `GET /usage`); CiteSeal Cloud side pending. Decided with the publisher: a one-time **move** of chosen local projects into a team
workspace (not two-way sync, not a personal backup), and documents in a folder on this computer are **re-pointed to
the same documents in cloud storage** before the move (nothing is uploaded to our servers).

## What happens today

Joining a team workspace sets the local workspace aside (`db.localBackup`) and shows only the server's projects.
Local projects come back when the person disconnects; nothing of them ever reaches the server. Findings,
highlights, labels, evidence records and sessions of a local project stay in the local store, keyed by its id.

## What the person sees

1. In a team workspace, the sidebar's **New** menu (and Home) offers **Bring a project from this computer**. It
   lists the local projects set aside, with each one's folders and how many findings and documents it has.
2. They pick one. If any of its folders is on this computer, or is "Files added to this project", the app asks
   for the same documents in Dropbox, OneDrive or Box: **Choose where these documents are now**. The person copies
   them there themselves first; the app cannot write outside its `_CiteSeal` folder.
3. The app matches every document on record to a file in the chosen cloud folder **by fingerprint**, not by name,
   and shows the result: matched, missing, or matched but different. The move cannot go ahead while a document is
   missing or different, unless the person chooses to leave that document behind (its record and findings move,
   marked as no longer reachable).
4. **Move to the team.** A progress bar while the history is sent. The project then appears in the team workspace
   as an ordinary shared project, owned by the person who moved it, with nobody else on it yet. They add people
   in its Team tab as usual.
5. The local copy stays in the set-aside workspace, marked **Moved to <workspace> on <date>**, read-only, so the
   local record is not lost and the move cannot happen twice.

## Rules

- **Who can move:** an owner or reviewer of the team workspace (the roles that can create a project).
- **Who it belongs to:** local profiles are not accounts. Everything done by any local profile is attributed on
  the server to the person moving it, and each moved entry keeps the original profile's name, for example
  "Moved from this computer; originally by John Q. Public".
- **History:** every local log entry of the project is sent, in its original order, with its original time. The
  server records when it received them, so the shared log shows both: when it happened, and when it was moved.
- **Nothing is rewritten silently:** documents re-pointed to cloud storage keep their original record; the move adds
  a log entry per document saying where it now lives and that the fingerprint matched.
- **Interrupted moves resume.** Entry ids are stable (`<device>-<local seq>`) and the server ignores an entry it
  already has, so a move cut off half way continues from where it stopped.
- **One project at a time**, and the app does nothing else with that project while it moves.

## Desktop app work (this repo)

1. **Choosing and matching** (`api.ts`, new `move.ts`)
   - `listMovableProjects()`: local projects in `db.localBackup`, not yet moved.
   - `planMove(projectId, newSources)`: for each local source, the cloud folder chosen; walks it and matches each
     evidence record by the provider's own hash computed from the local bytes (Dropbox content hash, Box SHA-1,
     OneDrive SHA-256 or SHA-1), so nothing has to be downloaded to match. Confirms each match by SHA-256 after
     download only where the provider's hash cannot be computed (OneDrive for Business QuickXor). Returns matched,
     missing and different lists.
2. **The move** (`share.ts`)
   - Register the project with the server under its existing id (`POST /projects` with the key wrapped for this
     computer). On 409 (id taken in that workspace) give it a new id and rewrite the project's local records to it.
   - Replace local sources with the cloud ones; append `evidence.relocate` entries (old location, new location,
     SHA-256, matched by which hash).
   - Publish the project's past local entries in order through the existing outbox, each payload carrying
     `moved: { by: <local profile name>, at: <original ts> }`, with attachments built from the current state
     (findings, annotations, file labels and links, frame grabs) and member ids mapped to the mover.
   - Queue every session of the project (`PUT /chats/:id`) and every derived copy (saved to `_CiteSeal`).
   - Finish with a `project.moved` entry: from which computer, how many entries, documents, sessions.
   - Mark the local project `movedTo: { server, projectId, at }`.
3. **Screens:** the picker, the "where are these documents now" step with the match report, progress, and the
   read-only "moved" state of the local copy.
4. **Tests:** a two-desktop test through the real server code (as in `tests/team.test.ts`): a local project with
   findings, highlights, labels, a session and a derived copy is moved; a teammate added afterwards sees all of it,
   with original times and names; an interrupted move resumes without duplicates; a local folder whose file differs
   from the cloud copy blocks the move.
5. **Manual:** chapter 7, a section "Moving a project from this computer to the team".

## Server work (CiteSeal Cloud and the self-hosted server)

The existing protocol already supports a move: register a project with a client-chosen id, append entries in
batches, idempotent on entry id, and store conversations. What is needed:

1. **Room for a burst of history.** A moved project can bring thousands of entries and dozens of sessions at once.
   - Check that `POST /projects/:id/entries` in batches of 200, back to back, is not throttled by a per-address
     rate limit, and that ~400 ms per batch from Europe is acceptable (10,000 entries ≈ 50 requests ≈ 20 s).
   - Consider allowing up to 500 entries per request (body size permitting) to halve that.
2. **Quota preflight:** `GET /usage` at the workspace address (signed, any member):
   `{ "entries": n, "chatBytes": n, "limits": { "entries": n|null, "chatBytes": n|null, "projects": n|null } }`,
   so the app can tell before starting whether a move fits, instead of failing half way. 404 means "no limits
   published" and the app goes ahead.
3. **A clear answer for an id already taken:** `POST /projects` with an id that exists in the workspace returns 409
   today; keep that, so the app can choose a new id.
4. **Nothing readable added.** Moved entries and conversations are encrypted like any other; the server cannot
   tell a moved entry from a new one and should not need to. The server log may record `project.create` as usual.
5. **Self-hosted server:** the same `GET /usage` (returning no limits) so both behave alike; ported from the cloud
   or written here.

## Not in this plan

- Moving a team project back to this computer.
- Keeping a local project and its team copy in step.
- Uploading documents to the server.
- Moving several projects in one step (one after another is fine).
