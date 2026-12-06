# 1. Getting started

This chapter takes you from the installer to a first answer: installing the app, the welcome it shows once, the
Home screen's four setup steps, and where things are in the window. It also covers how closing and quitting work,
working with nothing leaving the computer, and the settings each person keeps on their own computer.

To see the whole flow first, watch the [three-minute walkthrough](README.md#watch-a-review-first).

## Install and start

Download the installer for your computer from [citeseal.org/download](https://citeseal.org/download/): macOS
(Apple silicon or Intel) or Windows. Linux builds and earlier versions are on the
[releases page](https://github.com/CiteSeal/CiteSeal/releases).

- **macOS:** open the `.dmg` and drag CiteSeal to Applications.
- **Windows:** run the `.exe` and follow the installer.

To run the app from its source code instead, see the `README.md` in the repository.

At startup, CiteSeal shows its seal and "Opening your workspace" while it reads your projects, then the main window
once the Home screen is ready. In a team, it also waits for the workspace server's first answer, for at most a few
seconds; if the server is slow, the window opens anyway and the server's copy arrives in it.

The app stores its data (projects, evidence copies, audit log, access keys) in your user profile on this computer.
It encrypts the access keys for AI models (API keys) and the cloud sign-ins it saves. The key that unlocks them is
one entry named **CiteSeal** in your computer's own password store (Keychain on a Mac, Credential Manager on
Windows). If that store is unavailable, the app quits with a message. If you delete the entry, every saved access key
becomes unreadable and must be entered again.

## Closing and quitting

Closing the window, or quitting from the app menu (Cmd+Q on a Mac), closes CiteSeal's windows but keeps it running
in the background: in the menu bar at the top of the screen on a Mac, or in the notification area beside the clock on
Windows. The assistant finishes any answer it is writing. On a Mac, the app's icon also leaves the Dock until a
window is open again.

Click the CiteSeal icon in the menu bar or notification area for its menu:

- **Open CiteSeal** brings the window back. So does clicking the icon on Windows, or opening the app again from
  Applications or the Start menu.
- The next line of the menu shows how many sessions are running: those the assistant is answering now.
- **Quit CiteSeal** ends the app completely. If the assistant is still answering, the app asks first: quitting
  stops it, and what it has done so far is kept.

With a CiteSeal window in front, **Cmd+Option+Q** on a Mac or **Ctrl+Shift+Q** on Windows also quits the app, and asks
first if the assistant is still answering.

Signing out, restarting or shutting down the computer also ends the app.

## The welcome

The welcome appears once, the first time the app opens, and asks five things. Only your name is required. You can
leave every other step for later, or press **Skip setup** to go straight to the app.

1. **You.** Your name, and optionally your email address and organization. They stay on this computer; the app does
   not send them anywhere. Your name and email label what you do in the audit log and in exports. Under these, the
   screen asks **Have an invite link?** If you were sent a link to a workspace, paste it there and press **Join the
   workspace**: the app joins, writes in the name the workspace has for you, and says which workspace you are
   connected to. Then check your name and continue (see [Joining](10-teams.md#joining)).
2. **Your work.** What kind of work you do, and what you will use CiteSeal for. See [Your field](#your-field) below.
3. **Where you work.** On this computer alone, or with a team workspace (paste the invite link you were sent, if you
   did not on the first screen). This
   step also mentions **CiteSeal Cloud**, a team workspace run for you, so nobody on your team has to look after a
   server. You can join a workspace later from Settings.
4. **AI model.** Connect the model that will read your documents ([chapter 13](13-ai-models.md)). If you joined a
   CiteSeal Cloud workspace that came with its AI model, this step is skipped, and the next one names the model.
5. **Documents.** Connect Dropbox or OneDrive if your documents are there
   ([chapter 9](09-sources-and-cloud-storage.md)). For documents on this computer there is nothing to connect.

The welcome ends on **Home**, which lists the four steps to a first answer: connect an AI model, create a project,
point it at the documents, and ask your first question. The sidebar's **Get started** counts the same four steps
until they are done.

CiteSeal Cloud is open by invitation, and an invitation comes as an access code. **Ask for an access code** opens a
sign-up page in your browser; the app itself sends nothing. With an access code, you can create a workspace under
**Settings › Workspace server**.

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

Then tick what you will use CiteSeal for. The choices depend on the field: for DNA, they include checking
interpretation and statistics, and peer or defense review of another analysis. You can add a sentence of your own.

The assistant uses this to review the way your field does. It looks first at what matters in your work (for
toxicology: specimens, custody, concentrations, methods and quality control) and does not analyze or record findings
about aspects of the documents that do not bear on it. Anything outside your field that could matter, it mentions in
one line and leaves to you. Once you have chosen, the assistant does not ask about your field at the start of a
session.

Your field and these answers are sent to the AI model with every message, as part of its instructions; your name, email
and organization are not. Change them under **Settings › Your profile › Your work**; the change applies from the next
message you send. They are kept on this computer only, even in a team workspace, so each person sets their own.

## Appearance and the data folder

**Settings › This computer** holds what each person sets for themselves on their own computer: how the app looks,
where it keeps its data, and whether search by meaning is on.

- **Appearance:** **Match the system** (the default), **Light** or **Dark**. Each choice shows a small picture of the
  app in that look. The chosen one is marked with the seal, and the app changes at once.
- **Data folder:** where the app keeps its projects, its copies of documents and the audit log on this computer.
  **Open the folder** opens it in Finder, File Explorer or your file manager.
- **Search by meaning:** **Turn on** finds pages that say what you search for in other words, alongside word search
  ([chapter 3](03-files.md#search-by-meaning)). The first time, it downloads its model (about 67 MB). While it works
  through the documents, the card shows how many are done; after that, how many documents and passages can be searched.
  **Turn off** deletes what it made; the model stays.

## The Home screen

Until setup is finished, Home walks you through four steps and ticks each one off.

After that, Home shows where every project stands, most recently used first. Each project lists its documents, how
many sessions it has and when the latest started, its findings (to decide, confirmed, rejected) and how many files
are on record as evidence. A label on the right names the one thing that needs you: findings waiting for your
decision, no documents yet, or no session started. A project with nothing waiting is marked **Up to date**. Click a
project to open it. If a connected AI model has no access key on this computer, a notice appears above the list.

The four steps stay available under **Setup: add another AI model or folder** below the list, and **New project**
creates a project from here.

![Home screen with the four setup steps](../screens/setup.png)

| Step | What you do | Chapter |
|---|---|---|
| Connect an AI model | Pick the provider that runs the model, enter its access key, **Save and test**. | [13](13-ai-models.md) |
| Create a project | Name it and say what the review is about. | [2](02-projects-and-sessions.md) |
| Add documents | Choose a folder on this computer, or a folder in Dropbox or OneDrive. | [9](09-sources-and-cloud-storage.md) |
| Ask your first question | Open the project and start a session. | [2](02-projects-and-sessions.md) |

The model step stays open after you save, so you can see the test result. Green means the app reached the model's
provider and got a reply from the model you named.

## Working entirely on this computer

Nothing has to leave the machine. In Home's first step, **Connect an AI model**, choose **Ollama** or **LM Studio**,
which run a model on your own computer. In the third, **Add documents**, choose **A folder on this computer**. You
need no cloud account or app registration, and the public-address lookup (the app's check of this computer's
internet address) described in [chapter 12](12-audit-evidence-and-export.md#every-time-a-document-is-opened) is
skipped. With a hosted model and a local folder, the files stay where they are, but the text the assistant reads is
sent to that model.

## Finding your way around

- **Sidebar:** **Search**, Home, your projects, and your name at the bottom. Press your name for a menu with
  **Settings**, **Search** and, when you are not on a workspace server, the people you can act as: other people's
  profiles on this computer ([chapter 10](10-teams.md#on-one-computer)).
- **Settings:** Your profile, This computer, AI models, Cloud storage, Workspace server, Team. Open it from the menu
  under your name, or press Cmd+, (Ctrl+, on Windows and Linux).
- **Search:** press Cmd+K (Ctrl+K on Windows and Linux) anywhere, or **Search** in the sidebar, to find a project,
  session, finding, document on record, person or settings page by name and go straight to it. See
  [chapter 2](02-projects-and-sessions.md#finding-anything-in-the-app).
- **Lists to choose from:** a choice such as a filter, a role or a model shows what is chosen; click it, or press
  a key on it, to open its list. **↑** and **↓** move, **Enter** chooses and **Escape** closes. A long list, such as
  the people in a chronology filter or a provider's models, opens on a search: type a few letters of what you want,
  in order, and only what has them stays, the letters underlined. In a short list a letter goes to the next option
  that starts with it.
- **Tables:** press a column heading to sort by it, again to reverse the order, and a third time to return to the
  table's usual order. Empty cells always sort last. To resize a column, drag the edge of its heading, or move to the
  edge with Tab and use the arrow keys; double-click the edge, or press Home there, to put every column back.
  A column made narrower than what it holds cuts it short. The Files list keeps the widths you give its columns, for
  each project, on this computer; other tables go back to their own widths when you leave them.
- **A project:** tabs for Sessions, Files, Highlights, Board, Findings, Chronology, Review, People, Sources and Automated
  checks, plus a **⋯** menu at the top right with **Edit project**, **Project settings** (its models, its team and its
  audit log), **Export review…** and, for an owner, **Delete project…**. The same menu opens from **⋮** beside
  each project in the sidebar.
- **A file:** click a file's name anywhere to open it on the document screen: the page or the video, its title and
  labels, the files it is linked to, the findings about it, and your highlights and comments. See
  [chapter 3](03-files.md#the-document-screen).
- **More room:** hide the sidebar with the button beside the workspace name or Cmd+\\ (Ctrl+\\ on Windows and
  Linux); see [Making room](02-projects-and-sessions.md#making-room). In a narrow window the sidebar starts hidden
  and opens over the page, the session list becomes a row of titles above the conversation, and a document's details
  open over the page.
