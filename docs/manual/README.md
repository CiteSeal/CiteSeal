# CiteSeal: user manual

This manual is for the people who use the app: reviewers, project owners and whoever sets it up for a team.
Developer notes are in the [repository README](../../README.md).

The chapters follow the app: first the basics, then one chapter for each tab of a project in the order the tabs
appear, then setting up models, what each kind of file gives, the limits, and running a team's server.

| Chapter | Read it when you want to |
|---|---|
| [Start here, in plain words](00-start-here.md) | Never used it before? One worked example, the SFFA v. Harvard case, from install to exported report. |
| [1. Getting started](01-getting-started.md) | Install the app and get from an empty window to a first answer. How closing and quitting work. |

**A project, tab by tab**

| Chapter | Read it when you want to |
|---|---|
| [2. Projects and sessions](02-projects-and-sessions.md) | Create a project, ask the assistant questions, answer its questions, follow its work and keep what it writes. |
| [3. Files](03-files.md) | Browse, label, link and search every file, and read a document, video or recording on its own screen. |
| [4. Highlights](04-highlights.md) | Mark passages and discuss them in comments, and see every highlight in the project. |
| [5. Findings](05-findings.md) | Confirm or reject the assistant's findings, and write your own. |
| [6. Chronology](06-chronology.md) | Build the record of what happened and when, each fact with the passage that shows it. |
| [7. Review tables](07-review-tables.md) | Ask the same questions of many documents in a table, and check each answer. |
| [8. People](08-people.md) | Keep the who's who of the people and organizations in the documents. |
| [9. Sources and cloud storage](09-sources-and-cloud-storage.md) | Add or remove the folders a project reads, and connect Dropbox or OneDrive. |
| [10. Working as a team](10-teams.md) | Add people, set roles, and share a workspace through your own server or CiteSeal Cloud. |
| [11. Automated checks](11-automated-checks.md) | Download and read every file, and find copies, versions and shared numbers across them. |
| [12. Audit, evidence and export](12-audit-evidence-and-export.md) | Read the audit log, check the evidence record of each document, and export the review. |

**Setting up and reference**

| Chapter | Read it when you want to |
|---|---|
| [13. AI models](13-ai-models.md) | Connect Claude or another model, and understand what is sent to it. |
| [14. Documents, pictures, video and sound](14-file-types.md) | Know what the assistant can read in each kind of file, and how far to trust it. |
| [15. Limits and troubleshooting](15-limits-and-troubleshooting.md) | Find out what the app does not do, or fix a problem. |
| [16. Running a workspace server](16-running-a-server.md) | Install and look after the server a team shares. |

## Watch a review first

[![A three-minute walkthrough of a review in CiteSeal. Press to play.](../screens/citeseal-sffa-walkthrough.jpg)](../screens/citeseal-sffa-walkthrough.mp4)

This three-minute walkthrough follows one review from start to finish, using public court records from *Students for
Fair Admissions v. Harvard*: the 2019 opinion and the two expert reports. It creates a project, points it at the
folder and shows the automated checks, asks where the experts disagree and which side the court credited, and answers the
assistant's questions while it hands the reading to helpers. It then opens a finding's citation beside the linked
files, confirms the findings, asks for a chronology and a who's who, shows the files graph, verifies the audit log,
narrows it to one file and opens an entry, and exports the report. A narrator explains each step. The assistant's
reading took about seven minutes in all and is shown sped up.

## Three things to know before you rely on it

1. **The assistant is an AI model.** It proposes findings; a person confirms or rejects each one. Nothing it says
   is verified except the quotes in a finding, which the app checks word for word against the stored document.
2. **The app never changes your files.** It reads them, and it cannot edit, replace, move, rename or delete
   anything. The only thing it adds is new files, in a folder of its own named `_CiteSeal`: copies it made itself (a
   frozen copy: a PDF of a document so its pages stay fixed; text it recognized in a scan or picture (OCR); a captured
   video frame) and documents you asked the assistant to save, such as a timeline. Nothing the assistant does can
   change or delete an existing file.
3. **Document content goes to the model you choose.** Text, and pictures when the assistant looks at one, are sent
   to the service that runs that model. Choose a service whose data handling suits the material.

## Keeping this manual current

The manual lives in `docs/manual/` so that it changes in the same commit as the app. When a change alters what a
user sees or can do (a screen, a button label, a supported file type, a role's permissions, a limit), update the
matching chapter. Screenshots are in `docs/screens/`.
