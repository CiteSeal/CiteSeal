# Forensic AI Harness: user manual

This manual is for the people who use the app: reviewers, project owners and whoever sets it up for a team.
Developer notes are in the [repository README](../../README.md).

| Chapter | Read it when you want to |
|---|---|
| [1. Getting started](01-getting-started.md) | Install the app and get from an empty window to a first answer. |
| [2. AI models](02-ai-models.md) | Connect Claude or another model, and understand what is sent to it. |
| [3. Where your documents are](03-cloud-storage.md) | Use a folder on this computer, or connect Dropbox, OneDrive or Box, read-only. |
| [4. Projects and reviews](04-projects-and-reviews.md) | Create a project, choose folders, and ask the reviewer questions. |
| [5. Documents, pictures and video](05-file-types.md) | Know what the reviewer can read in each kind of file, and how far to trust it. |
| [6. Findings, evidence and the audit log](06-findings-evidence-audit.md) | Confirm or reject findings, check file integrity, and export a review. |
| [7. Working as a team](07-teams.md) | Add people, set roles, and share a workspace through a server. |
| [8. Limits and troubleshooting](08-limits-and-troubleshooting.md) | Find out what the app does not do, or fix a problem. |
| [9. Running a workspace server](09-running-a-server.md) | Install and look after the server a team shares. |

## Three things to know before you rely on it

1. **The reviewer is an AI model.** It proposes findings; a person confirms or rejects each one. Nothing it says
   is verified except the quotes in a finding, which the app checks word for word against the stored document.
2. **The app never changes your files.** It only reads local folders, asks each cloud provider for read-only
   access, and has no way to write, move or delete.
3. **Document content goes to the model you choose.** Text, and pictures when the reviewer looks at one, are sent
   to that model's endpoint. Choose an endpoint whose data handling suits the material.

## Keeping this manual current

The manual lives in `docs/manual/` so that it changes in the same commit as the app. When a change alters what a
user sees or can do (a screen, a button label, a supported file type, a role's permissions, a limit), update the
matching chapter. Screenshots are in `docs/screens/`.
