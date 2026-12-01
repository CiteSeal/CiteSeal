# Running it as a hosted service

The self-hosted server and the hosted service run the same relay (`createRelay` in `server/src/app.ts`). The
hosted service is CiteSeal Cloud, in its own repository, which pins this one and adds what only a hosted service
has. This note records what hosting many teams needs, what is in place, and what is not built yet.

## What the service holds

Only what the self-hosted server holds: an account directory (names, roles, public keys, project membership) and
ciphertext (project logs and conversations). No documents, no model keys, no cloud sign-ins, and no key that can
read the ciphertext. A breach of the service exposes who is on which team and how much they wrote, not what they
wrote.

## In place

- **Team isolation in the data model.** Every row names its workspace, ids a computer chooses are unique only
  within one, and every request is scoped to the workspace its address names. A project id from another workspace
  answers "not found".
- **No shared secrets.** There are no passwords or long-lived tokens to steal; each computer signs its requests.
- **Stateless servers.** Stored data is all in Postgres and ordering comes from a row lock per project, so several
  copies of the server can share one database.
- **Creating a workspace from the app** (CiteSeal Cloud), open, closed, or by access code the operator hands out.
  There is no email confirmation.
- **A live hub the copies share** (CiteSeal Cloud): one Durable Object per workspace passes live messages and
  change notices between the running copies. The relay takes any hub through its `Live` interface; the server in
  this repository keeps one in memory, which is right for its single process.
- **One stream per computer.** `GET /events` carries change notices and, for the computer's projects, live
  messages and session notices, so a connected computer holds one connection however many projects it is in.

## Not built yet

| Needed | Notes |
|---|---|
| Single sign-on per workspace, switched on | The relay asks its host for each workspace's sign-on, and CiteSeal Cloud keeps an issuer and client ID per workspace, but its Worker runs with sign-on off and nothing lets an owner set it. |
| Limits and metering | Storage per team, entry and conversation size caps per plan. `GET /usage` already reports totals and has a place for limits; all are unlimited. |
| Billing | Plans, payment, suspension that stops writes but keeps reads. |
| Team deletion and export | A way for an owner to download the team's ciphertext and delete the team. |
| Operations | Backups and restore drills, monitoring, an abuse contact, a status page. |
| A shared hub for several self-hosted processes | Only needed by someone running more than one process of the server in this repository: Postgres LISTEN/NOTIFY or Redis behind the `Live` interface. |
| Key rotation | Re-issue a project key when a member is removed. Needed for self-hosted too. |
| Recovery | If every computer in a project is lost, its data is unreadable. A printed recovery key per project would cover this. |

## A decision to make before building it

Account data is readable by the operator. If team and member names should also be hidden from the service, they
have to move inside an encrypted team record, the way project names already live inside the project log. That is
more work in the app (the directory would be decrypted on each computer) and should be decided before sign-up is
built.
