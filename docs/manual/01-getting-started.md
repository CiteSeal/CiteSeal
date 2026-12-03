# 1. Getting started

To see the whole flow before you start, watch the [three-minute walkthrough](README.md#watch-a-review-first).

## Install and start

Download the installer for your computer from [citeseal.org/download](https://citeseal.org/download/): macOS
(Apple silicon or Intel) or Windows. Builds for Linux and earlier versions are on the
[releases page](https://github.com/CiteSeal/CiteSeal/releases).

- **macOS:** open the `.dmg` and drag CiteSeal to Applications.
- **Windows:** run the `.exe` and follow the installer.

To run the app from its source code instead, see the `README.md` in the repository.

When it starts, CiteSeal shows its seal and "Opening your workspace" while it reads your projects. The main window
takes its place once the Home screen is ready. If you work in a team, it also waits for the workspace server's first
answer, for at most a few seconds; with a slow server the window opens anyway and the server's copy arrives in it.

The app stores its data (projects, evidence copies, audit log, locked access keys) in your user profile on this
computer. Access keys for AI models (API keys) and cloud sign-ins are saved locked (encrypted). The key that
unlocks them is kept in your computer's own password store (Keychain on a Mac, Credential Manager on Windows) as
one entry named **CiteSeal**. If that store is unavailable, the app quits with a message. If you delete the entry,
every saved access key becomes unreadable and has to be entered again.

## Closing and quitting

Closing the window, or quitting from the app menu (Cmd+Q on a Mac), closes CiteSeal's windows but keeps it running
in the background, in the menu bar at the top of the screen on a Mac or in the notification area beside the clock on
Windows. The assistant finishes any answer it is writing. On a Mac the app's icon also leaves the Dock until a
window is open again.

Click the CiteSeal icon there for its menu:

- **Open CiteSeal** brings the window back. On Windows, clicking the icon does the same. Opening the app again from
  Applications or the Start menu also brings back the window.
- The line below says how many sessions are running: those the assistant is answering now.
- **Quit CiteSeal** ends the app completely. If the assistant is still answering, the app asks first: quitting
  stops it, and what it has done so far is kept.

With a CiteSeal window in front, **Cmd+Shift+Q** on a Mac or **Ctrl+Shift+Q** on Windows does the same as **Quit
CiteSeal**, including the question when the assistant is still answering.

Signing out, restarting or shutting down the computer ends the app as well.

## The welcome

The first time the app opens it asks five things. Only your name is required; every other step can be left for
later, and **Skip setup** goes straight to the app. The welcome is shown once.

1. **You.** Your name, and optionally your email address and organization. They are kept on this computer. Your name
   and email label what you do in the audit log and in exports. The app does not send them anywhere.
2. **Your work.** What kind of forensic work you do, and what you will use CiteSeal for. See
   [Your field](#your-field) below.
3. **Where you work.** On this computer alone, or with a team workspace (paste the invite link you were sent). You
   can join a workspace later from Settings.
4. **AI model.** Connect the model that will read your documents ([chapter 2](02-ai-models.md)).
5. **Documents.** Connect Dropbox, OneDrive or Box if your documents are there
   ([chapter 3](03-cloud-storage.md)). If they are on this computer there is nothing to connect.

The third step also mentions **CiteSeal Cloud**, a team workspace run for you, so nobody on your team has to look
after a server. It is open by invitation. **Ask for an access code** opens a sign-up page in your browser; the app
itself sends nothing. With an access code you can create a workspace under **Settings › Workspace server**. If you
were sent an invite link, paste it in this step instead.

## Your field

Choose the field closest to yours:

- Audit and forensic accounting
- Digital forensics and e-discovery
- Toxicology and drug chemistry
- DNA and forensic biology
- Forensic pathology and medicine
- Questioned documents and handwriting
- Legal and litigation review
- Investigations and compliance
- Another field, which you describe in your own words

Then tick what you will use CiteSeal for. The choices depend on the field; for DNA, for example, they include checking
interpretation and statistics, and peer or defense review of another analysis. You can add a sentence of your own.

The assistant uses this to review the way your field does. It looks first at what matters in your work (for
toxicology: specimens, custody, concentrations, methods and quality control) and does not analyze or record findings
about aspects of the documents that do not bear on it. If it comes across something outside your field that could
matter, it mentions it in one line and leaves it to you. It also stops asking you about your field at the start of
each session.

Your field and these answers are sent to the AI model with every message, as part of its instructions. Your name,
email and organization are not. Change them under **Settings › Your profile › Your work**; the change applies to the
next message you send. They are kept on this computer only, also when you work in a team workspace, so each person
sets their own.

### Appearance and the data folder

**Settings › This computer** holds what each person sets for themselves on their own computer:

- **Appearance:** pick **Match the system** (the default), **Light** or **Dark**. Each choice shows a small picture of
  the app in that look. The chosen one is marked with the seal, and the app changes at once.
- **Data folder:** where the app keeps its projects, its copies of documents and the audit log on this computer.
  **Open the folder** opens it in Finder, File Explorer or your file manager.

## The Home screen

Until setup is finished, Home walks you through four steps and ticks each one off.

Once all four are done, Home shows where every project stands, most recently used first. Each project
lists its documents, how many sessions it has and when the latest started, its findings (to decide, confirmed,
rejected) and how many files are on record as evidence. A label on the right names the one thing that needs you:
findings waiting for your decision, no documents yet, or no session started. A project with nothing waiting is marked
**Up to date**. Click a project to open it. A notice appears above the list if a connected AI model has no access
key on this computer.

The four steps stay available under **Setup: add another AI model or folder** below the list, and **New project**
creates one from here.

![Home screen with the four setup steps](../screens/setup.png)

| Step | What you do | Chapter |
|---|---|---|
| Connect an AI model | Pick the service that runs the model, enter its access key, **Save and test**. | [2](02-ai-models.md) |
| Create a project | Name it and say what the review is about. | [4](04-projects-and-reviews.md) |
| Add documents | Choose a folder on this computer, or a folder in Dropbox, OneDrive or Box. | [3](03-cloud-storage.md) |
| Ask your first question | Open the project and start a session. | [4](04-projects-and-reviews.md) |

The model step stays open after you save so you can see the test result. A green result means the app reached the
model's service and got a reply from the model you named.

## Working entirely on this computer

Nothing has to leave the machine. In Home's first step, **Connect an AI model**, choose **Ollama** or **LM Studio**,
which run a model on your own computer, and in its third, **Add documents**, choose **A folder on this computer**. No cloud account or app registration is needed,
and the public-address lookup described in [chapter 6](06-findings-evidence-audit.md) is skipped.
If you use a hosted model with a local folder, the files stay where they are but the text the assistant reads is
sent to that model.

## Finding your way around

- **Sidebar:** **Search**, Home, your projects, and your name at the bottom. Press your name for a menu with
  **Settings**, **Search** and, when you are not on a workspace server, the people you can act as.
- **Settings:** Your profile, This computer, AI models, Cloud storage, Workspace server, Team. Open it from the menu under your name, or press
  Cmd+, (Ctrl+, on Windows and Linux).
- **Search:** press Cmd+K (Ctrl+K on Windows and Linux) anywhere, or **Search** in the sidebar, to find a project,
  session, finding, document on record, person or settings page by name and go straight to it. See
  [chapter 4](04-projects-and-reviews.md#finding-anything-in-the-app).
- **Tables:** press a column heading to sort by it, again to reverse the order, and a third time to return to the
  table's usual order. Empty cells always sort last. The Files tab lists files only, not folders. A text version
  the app made stays under the document it was made from; one whose original is not in the folder listing is grouped at the end under **Made by the app
  from files not listed here**. Drag the edge of a column heading to make that column wider or narrower, or move to the edge
  with Tab and use the arrow keys; double-click the edge, or press Home there, to put every column back.
- **A project:** tabs for Sessions, Findings, Chronology, People, Highlights, Files, Cross-checks, Sources, Team and
  Audit log, and a
  **⋯** menu at the top right with **Edit project**, **Export review**, **Check every document against its
  fingerprint** and, for an owner, **Delete project…**. The same menu opens from **⋮** beside each project in the sidebar.
- **A file:** click a file's name anywhere to open it on the review screen: the page or the video, its title and
  labels, the files it is linked to, the findings about it, and your highlights and comments. See
  [chapter 6](06-findings-evidence-audit.md#the-file-review-screen).
- **More room:** the button beside the workspace name hides the sidebar; Cmd+\\ (Ctrl+\\ on Windows and Linux) hides it or
  brings it back.
  In a narrow window the sidebar starts hidden and opens over the page, the session list becomes a row of titles
  above the conversation, and a document's details open over the page.
