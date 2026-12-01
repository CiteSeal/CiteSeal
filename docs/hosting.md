# Running it as a hosted service

The self-hosted server and a hosted one are the same program. This note records what is already in place for
hosting many teams, and what is not built yet.

## What the service would hold

Only what the self-hosted server holds: an account directory (names, roles, public keys, project membership) and
ciphertext (project logs and conversations). No documents, no model keys, no cloud sign-ins, and no key that can
read the ciphertext. A breach of the service exposes who is on which team and how much they wrote, not what they
wrote.

## Already in place

- **Team isolation in the data model.** Every table row carries a team id, and every authenticated request is
  scoped to the team of the computer that signed it. A project id from another team answers "not found".
- **No shared secrets.** There are no passwords or long-lived tokens to steal; each computer signs its requests.
- **Nearly stateless servers.** Stored data is all in Postgres and ordering comes from a row lock per project, so
  several server processes can share one database. The exception is the live hub (see below).
- **Optional single sign-on**, per deployment.

## Not built yet

| Needed | Notes |
|---|---|
| Team sign-up | Today a team is created once, when a server starts empty. A hosted service needs "create a team" with email confirmation, which in turn needs outgoing email. |
| Single sign-on per team | Sign-on is configured for the whole deployment. Each team would bring its own identity provider. |
| Limits and metering | Storage per team, entry and conversation size caps per plan, request rate limits. |
| Billing | Plans, payment, suspension that stops writes but keeps reads. |
| Team deletion and export | A way for an owner to download the team's ciphertext and delete the team. |
| Operations | Backups and restore drills, monitoring, an abuse contact, a status page. |
| A shared live hub | Live messages (typing, streamed answers, and the notices that a shared session's lock or queue changed) are fanned out in the memory of one server process. Apps also poll shared sessions, so a missed notice only delays a turn. With several processes behind a load balancer they must share a hub, for example Postgres LISTEN/NOTIFY or Redis. |
| Key rotation | Re-issue a project key when a member is removed. Needed for self-hosted too. |
| Recovery | If every computer in a project is lost, its data is unreadable. A printed recovery key per project would cover this. |

## A decision to make before building it

Account data is readable by the operator. If team and member names should also be hidden from the service, they
have to move inside an encrypted team record, the way project names already live inside the project log. That is
more work in the app (the directory would be decrypted on each computer) and should be decided before sign-up is
built.
