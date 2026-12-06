# CiteSeal: user manual

This manual is for the people who use the app: reviewers, project owners and whoever sets it up for a team.
Developer notes are in the [repository README](../../README.md).

The chapters follow the app: first the basics, then one chapter for each tab of a project in the order the tabs appear,
then setting up models, what the assistant can read in each kind of file, the limits, and running a team's server.

| Chapter | Read it when you want to |
|---|---|
| [Start here: CiteSeal in plain words](00-start-here.md) | Follow one worked example, the SFFA v. Harvard case, from install to exported report. |
| [1. Getting started](01-getting-started.md) | Install the app and get from an empty window to a first answer. How closing and quitting work. |

**A project, tab by tab**

| Chapter | Read it when you want to |
|---|---|
| [2. Projects and sessions](02-projects-and-sessions.md) | Create a project, ask the assistant questions, answer its questions, follow its work and keep what it writes. |
| [3. Files](03-files.md) | Browse, label, link and search every file, by its words or by meaning. Read a document, video or recording on the document screen, put two documents side by side, split a PDF that holds several, and save a scan as a searchable PDF. |
| [4. Highlights](04-highlights.md) | Mark, tag and link passages, discuss them in comments, see every highlight in the project, and lay them out on a board. |
| [5. Findings](05-findings.md) | Confirm or reject the assistant's findings, and write your own. |
| [6. Chronology](06-chronology.md) | Build the record of what happened and when, each fact with the passage that shows it. |
| [7. Review tables](07-review-tables.md) | Ask the same questions of many documents in a table, and check each answer. |
| [8. People](08-people.md) | Keep the who's who of the people and organizations in the documents, match the names that belong to one person, and see who wrote to whom in the email and chats. |
| [9. Sources and cloud storage](09-sources-and-cloud-storage.md) | Add or remove the folders a project reads, and connect Dropbox or OneDrive. |
| [10. Working as a team](10-teams.md) | Add people, set roles, and share a workspace through your own server or CiteSeal Cloud. |
| [11. Automated checks](11-automated-checks.md) | Download and read every file, and find copies, versions and shared numbers across them. |
| [12. Audit, evidence and export](12-audit-evidence-and-export.md) | Read the audit log, check the evidence record of each document, and export the review as a PDF or Word report, an Excel workbook or JSON. |

**Setting up and reference**

| Chapter | Read it when you want to |
|---|---|
| [13. AI models](13-ai-models.md) | Connect Claude or another model, and understand what is sent to it. |
| [14. Documents, pictures, video and sound](14-file-types.md) | Know what the assistant can read in each kind of file, and how far to trust it: Word, PowerPoint, email and mailboxes, WhatsApp chats, ZIP archives, spreadsheets, scans, pictures, video and sound. |
| [15. Limits and troubleshooting](15-limits-and-troubleshooting.md) | Find out what the app does not do, or fix a problem. |
| [16. Running a workspace server](16-running-a-server.md) | Install and look after the server a team shares. |

## Where to find a feature

| To | Go to |
|---|---|
| Lay highlights from several documents out beside one another, with notes and groups | [The board](04-highlights.md#the-board), chapter 4 |
| Tag a highlight, or link two passages that belong together | [Tags](04-highlights.md#tags) and [Linked passages](04-highlights.md#linked-passages), chapter 4 |
| Read two documents, or two places in one document, next to each other | [Any two documents side by side](03-files.md#any-two-documents-side-by-side), chapter 3 |
| Read a scan against its transcript | [A document beside its transcription](03-files.md#a-document-beside-its-transcription), chapter 3 |
| Find pages that say what you mean in other words | [Search by meaning](03-files.md#search-by-meaning), chapter 3 |
| Search the words of every document | [Searching every document](03-files.md#searching-every-document), chapter 3 |
| Find a project, session, finding or person by name (Cmd+K or Ctrl+K) | [Finding anything in the app](02-projects-and-sessions.md#finding-anything-in-the-app), chapter 2 |
| Split a volume of exhibits into its documents | [Files that hold several documents](03-files.md#files-that-hold-several-documents), chapter 3 |
| See who emailed or messaged whom, and say by hand who an address or name belongs to | [Who wrote to whom](08-people.md#who-wrote-to-whom), chapter 8 |
| Make "T. Becker" and "Tom Becker" one person | [Matching names by hand](08-people.md#matching-names-by-hand), chapter 8 |
| Read a mailbox or an Outlook data file (.mbox, .pst, .ost) | [Email](14-file-types.md#email) and [Outlook data files](14-file-types.md#outlook-data-files-pst-and-ost), chapter 14 |
| Read a WhatsApp chat export, or a screenshot of text messages | [WhatsApp chat exports](14-file-types.md#whatsapp-chat-exports) and [Screenshots of text messages](14-file-types.md#screenshots-of-text-messages), chapter 14 |
| Read the files inside a ZIP archive | [ZIP archives](14-file-types.md#zip-archives), chapter 14 |
| Read a PowerPoint presentation | [PowerPoint presentations](14-file-types.md#powerpoint-presentations), chapter 14 |
| Read a spreadsheet, including everything an .xls holds | [Spreadsheets](14-file-types.md#spreadsheets) and [What else an .xls gives](14-file-types.md#what-else-an-xls-gives), chapter 14 |
| Write out a scan in its layout, or the speech in a recording | [Formatted transcripts](14-file-types.md#formatted-transcripts) and [Speech in recordings and video](14-file-types.md#speech-in-recordings-and-video), chapter 14 |
| Save a scan as a PDF that can be searched | [A searchable PDF of a scan](03-files.md#a-searchable-pdf-of-a-scan), chapter 3 |
| Export a document's comments, one session, or the whole review, as a PDF or a Word document | [Exporting a document's comments](03-files.md#exporting-a-documents-comments), [Exporting a session](02-projects-and-sessions.md#exporting-a-session) and [Exporting a review](12-audit-evidence-and-export.md#exporting-a-review) |
| Have a second model read what a provider refuses | [When a provider refuses what it is sent](13-ai-models.md#when-a-provider-refuses-what-it-is-sent), chapter 13 |

## Watch a review first

[![A three-minute walkthrough of a review in CiteSeal. Press to play.](../screens/citeseal-sffa-walkthrough.jpg)](../screens/citeseal-sffa-walkthrough.mp4)

This three-minute walkthrough follows one review from start to finish, using public court records from *Students for
Fair Admissions v. Harvard*: the 2019 opinion and the two expert reports. It creates a project, points it at the folder
and shows the automated checks, asks where the experts disagree and which side the court credited, and answers the
assistant's questions while it hands the reading to helpers. It then opens a finding's citation beside the linked files
and confirms the findings. It asks for a chronology and a who's who, shows the file graph, verifies the audit log,
narrows it to one file and opens an entry, and exports the report. A narrator explains each step. The assistant's
reading took about seven minutes in all and is shown sped up.

## Three things to know before you rely on it

1. **The assistant is an AI model.** It proposes findings; a person confirms or rejects each one. The app checks
   the quotes in findings, chronology facts, review-table answers, who's-who entries and documents the assistant
   saves, word for word (spacing ignored) against the stored document. Nothing else the assistant says is verified.
2. **The app never changes your files.** It reads them, and it cannot edit, replace, move, rename or delete
   anything. The only thing it adds is new files, in a folder of its own named `_CiteSeal`:
   - copies it made itself: a [frozen copy](03-files.md#frozen-copies-of-text-documents) (a PDF of a document so its
     pages stay fixed), OCR text recognized in a scan or picture, a captured video frame;
   - documents you asked the assistant to save, such as a chronology.
3. **Document content goes to the model you choose.** Text, and pictures when the assistant looks at one, are sent
   to the provider that runs that model. Choose a provider whose data handling suits the material.
