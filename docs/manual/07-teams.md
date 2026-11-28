# 7. Working as a team

## Roles

| A person can | Owner | Reviewer | Viewer |
|---|---|---|---|
| Read projects they belong to, their findings, evidence and reviews | Yes (all projects) | Yes | Yes |
| Start reviews, confirm or reject findings | Yes | Yes | No |
| Connect their own cloud account, create a project | Yes | Yes | No |
| Add or change AI models, remove cloud connections | Yes | No | No |
| Add, change or remove people; choose who is on a project | Yes | No | No |
| Read the workspace-wide audit log, set up the workspace server | Yes | No | No |

There must always be at least one owner.

## On one computer

Without a server, **Settings > Team** holds a list of people who share this computer, and **Acting as** in the
sidebar switches between them. There is no sign-in: this mode records who did what on trust, and suits one person or
a trial.

## Across computers: the workspace server

For a real team, someone runs the workspace server (see the [repository README](../../README.md#workspace-server-server))
and each person signs in from **Settings > Workspace server** with three values from whoever runs it: the server
address, the identity provider's address, and a client ID. Sign-in goes through your organisation's own identity
provider.

Owners invite people by email under **Settings > Team**. The first time someone signs in with that email, the
membership is tied to their account at the identity provider.

### What is shared and what stays on your computer

| Shared through the server | Stays on each computer |
|---|---|
| People and roles | AI model settings and API keys |
| Projects and their sources | Cloud sign-ins |
| Findings and who reviewed them | The copies of the documents |
| Evidence records (file, version, fingerprint, who acquired it) | |
| The audit log | |
| Reviews, read-only to teammates | |

Points that follow from this:

- **Shared projects use cloud folders only.** A folder on one person's computer cannot be added.
- **Each reviewer uses their own cloud account.** A shared source is "this provider, this folder"; you need your own
  access to it.
- **Only the person who started a review can add to it.** Others can read it.
- **Shared reviews contain document text.** The server's database therefore holds excerpts of the documents that
  were reviewed. Protect it accordingly.
- **Recording a finding needs the server.** If it cannot be reached, the finding is not stored and the reviewer is
  told.
- **Addresses are recorded twice.** Each desktop reports its own network addresses with every document access and
  model call, and the server adds the address the report came from.
- **Fingerprint conflicts are flagged.** If two people acquire the same file version and get different fingerprints,
  both records are marked on the Evidence tab.
- **Your local workspace is set aside** while you are signed in and comes back when you sign out. It is not uploaded.
