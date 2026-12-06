# 9. Sources and cloud storage

The **Sources** tab lists the folders a project reads its documents from. A folder can be on this computer or in
Dropbox or OneDrive, and one project can have several of either kind. Here you add and remove folders, point a
folder at its new place when it has moved, and connect Dropbox or OneDrive. The chapter also says what the app adds
to your storage, which is the only thing it writes there.

## Adding and removing folders

A new project offers two choices on the Sources tab: **A folder on this computer** or **A folder in cloud storage**
(see [A folder on this computer](#a-folder-on-this-computer) and [Cloud storage](#cloud-storage) below). **Add a
folder** adds another of either kind. Beside a Dropbox or OneDrive folder, **Open in Dropbox** (or OneDrive) opens it
on that service's website.

Under each folder is the line **Read only: the app never changes a file in this folder** and the date it was added.
The app reads the folder's files and never edits, moves or deletes one. The only thing it adds is a document you ask
it to save, in its own `_CiteSeal` folder (see [What the app adds to your storage](#what-the-app-adds-to-your-storage)).

Removing a folder stops the assistant reaching it. The app asks you to confirm first. Documents already
acquired keep their evidence records and fingerprints.

Adding or removing a folder at once updates the Files tab and the documents a
[review table](07-review-tables.md#choosing-the-documents) can ask about.

## When a cloud folder has moved

If a project's documents are no longer where the app last found them, point the folder at its new place
instead of adding it again. There are two cases:

- **The folder was moved within the same account.** Click **Folder moved…** beside it and open the folder where
  the documents are now.
- **The account is not connected on this computer**, because you signed out or are on a new computer. The folder
  shows a notice that its Dropbox (or OneDrive) account is not connected. Click **Reconnect Dropbox and
  find the folder…**, click **Connect Dropbox**, sign in (a new sign-in is fine), then open the folder where the
  documents are now.

Click **Check the documents**. The app reads every file in the folder and finds each document on record by its
fingerprint, not its name, so a renamed file is still found. Before anything changes, it shows:

- the documents found with the same fingerprint, and where each one is now;
- the documents with a same-named file whose content differs, which the app does not take for the document on record;
- the documents not found at all.

Click **Point the folder here** to apply it. The app points the folder and every document found at their new place.
Fingerprints never change, and each document is checked against its fingerprint again whenever it is read. A
document not found keeps its evidence record and findings, and its record still names where it was. If none of the
documents on record are in the folder you chose, nothing changes.

The audit log records the folder's old and new account and location, each document re-pointed with where it was
and where it is now, and each document not found. In a shared project your teammates see the new location; each
still opens the folder with their own account.

You must choose a folder on the same storage service the documents came from. To use documents copied to another
storage service, add that folder to the project.

## A folder on this computer

Choose **A folder on this computer** and pick the folder. There is no account and nothing to register.

- Files are read where they are. Nothing is uploaded, moved or changed.
- The assistant can reach only what is inside that folder.
- Each file it opens is given a fingerprint and recorded as evidence, like a cloud file. No second copy is kept
  unless you turn on **Keep a sealed copy of every document opened** (see
  [chapter 12](12-audit-evidence-and-export.md#no-copies-are-kept-unless-you-ask)).
- The app tells versions of a file apart by its size and last-changed time. If the file changes on disk and is
  opened again, a new evidence record is made and the earlier one is kept.
- Local folders are not available in a shared workspace, because teammates could not open them.

## Cloud storage

The app reads documents from Dropbox and OneDrive. It never edits, replaces, moves, renames or deletes
anything there. It does add files of its own, in one folder named `_CiteSeal`. To connect an account, see
[Dropbox and OneDrive: just sign in](#dropbox-and-onedrive-just-sign-in).

### What the app adds to your storage

The app makes some documents itself from yours:

- a **frozen PDF** of a text document (see [frozen copies](03-files.md#frozen-copies-of-text-documents));
- the **OCR text** of a picture or scan, with a file beside it of where each word sits on the scanned pages and the
  tables found there (`… .ocr.txt.positions.json.gz`);
- the **formatted transcript** a model writes of a scan or handwriting;
- a **frame captured from a video**;
- a **document the assistant wrote** in a session and was asked to save, such as a timeline (see
  [chapter 2](02-projects-and-sessions.md#saving-what-the-assistant-wrote)).

Each is saved as a new file in a folder named `_CiteSeal`, directly inside the folder you gave the project, beside
the documents it came from. In a shared project your teammates' apps read the same copies from there.

- **Only that folder, only new files.** A copy is named after the app's record of the original document, for example
  `ev_3f2a… P001.pdf.frozen.pdf`. If a file of that name is already there it is left as it is. A document the
  assistant saved is named after its title, with " (2)" and so on added if that name is taken.
- **Nothing else is touched.** The app can create a file in `_CiteSeal` and read it back. It cannot replace,
  change, move, rename or delete anything, there or anywhere else, and every request is checked against that rule
  before it is sent.
- **The assistant can only read.** When it freezes or transcribes a document, or saves a document it wrote, the
  app saves the result in that folder under a name the app chooses. The assistant cannot change, replace, move or
  delete any file.
- **The folder is skipped when reading.** It is not listed, searched or opened as documents, so a copy is never
  taken for an original.
- **It is recorded.** Each save is an audit log entry with the file's name and fingerprint. A copy read back is
  checked against that fingerprint and refused if it differs.
- **You can see them in the app.** The **Sources** tab lists, under each folder, the files the app made from it:
  what each one is, the document it was made from, its fingerprint and when it was made. Click one to open it.
- **A folder on this computer gets only the documents the assistant saved.** These go, as new files, into a
  `_CiteSeal` folder the app makes inside that folder; a name already taken gets " (2)" added, so nothing is
  replaced. The app's other copies of local files stay in its own storage.

Dropbox and OneDrive have no "add files only" permission, so the app must ask to read and write. Its own code, not
the storage service, keeps it to the rules above. You can delete the `_CiteSeal` folder at any time; the app keeps its
own copy of each file it made.

**Accounts connected before the app could save its copies beside your documents** allow reading only. The app keeps
working and keeps its copies on this computer, and **Settings › Cloud storage** says under the account "Reads your
files. Connect again to let the app save the copies it makes beside them." If the account uses your organization's own
registration, first add the write permission to it (see
[Registering your organization's own app](#registering-your-organizations-own-app)). Then press **Disconnect account…**
and connect the account again; the waiting copies are saved then.

### Dropbox and OneDrive: just sign in

Choose **A folder in cloud storage** when adding documents, or go to **Settings › Cloud storage**. Either one shows
the chooser: a list of the storage services you can connect. If the chooser shows **Ready to connect** under Dropbox
or OneDrive, there is nothing to set up: choose it, press **Sign in**, and approve the request in the browser window
that opens. Your browser then hands control back to the app. The request, shown as coming from the CiteSeal app, asks to
read your files and to add files (see above).

- The sign-in is stored on this computer only. Files go from Dropbox or OneDrive straight to this computer, through
  no one else's servers.
- Your organization may block apps it has not approved. If Dropbox or OneDrive says the app needs an administrator's
  approval, ask them to approve it, or use your organization's own registration as described next.
- To use your own registration anyway, choose Dropbox or OneDrive in the chooser, then click **Use your
  organization's own app registration** below the explanation of the sign-in. The ID you enter replaces the built-in
  one for new sign-ins; accounts already connected keep working.

If the chooser shows **Needs a one-time app registration**, this copy of the app has no built-in registration for
that storage service. Register one as described next, then choose the service, enter the values from the
registration and press **Sign in**.

### Registering your organization's own app

Without a built-in registration, Dropbox or OneDrive needs an "app registration": a record, owned by your
organization, that tells the service which app is asking for access. This is a one-time task, usually for an
administrator. **Settings › Cloud storage** gives step-by-step instructions for each storage service with the values
to copy. In short:

| Storage service | What to create | Permissions |
|---|---|---|
| Dropbox | A scoped app with Full Dropbox access | `files.metadata.read`, `files.content.read`, `files.content.write` |
| OneDrive | A Microsoft Entra ID app, platform "Public client/native (mobile & desktop)" | Delegated `Files.ReadWrite.All`, `User.Read` |

The write permission only lets the app add its own files in `_CiteSeal` (see
[What the app adds to your storage](#what-the-app-adds-to-your-storage)); it never changes a file of yours.

Both registrations use the redirect address `http://localhost:47823/oauth/callback`, where your browser hands the
sign-in back to the app on this computer.

The services' settings pages change; if a step in the app does not match what you see, look for the names above.

### Connecting

Once you have signed in, the account appears in the list under **Settings › Cloud storage**. You can connect more
than one storage service. **Disconnect account…** deletes the stored sign-in from this computer, after you confirm.
Nothing in the account is changed, and files and evidence already acquired are not affected.

### What the app can see

Connecting an account lets the app read what that account can read. A project narrows this: the assistant can reach
only the project's folders, and cannot list, search or open anything outside them.

### Dropbox shared folders in a shared project

In a team workspace ([chapter 10](10-teams.md)) each person reads a project's Dropbox folders with their own Dropbox
account. The folder must be in a Dropbox shared folder shared with each of them. Each person can keep that shared
folder at a different place, for example `/Smith Case` for one and `/Clients/2026/Smith Case` for another.

- **The app finds it for you.** When a folder is added to a shared project, the app notes which shared folder it is in
  and where inside it. Each teammate's app looks for that shared folder in their own Dropbox, so their listings,
  searches and documents follow where they keep it.
- **Documents are the same documents.** A document someone else opened is found in your Dropbox by its place in the
  project's folder and checked against its fingerprint before it is shown. A file that does not match is refused.
- **If your Dropbox does not have it,** the **Sources** tab says under the folder that its documents cannot be opened
  on this computer, and why. Usually the shared folder has not been shared with your Dropbox account, or you have not
  added it to your Dropbox yet (on dropbox.com, under **Shared**). Once it is there, the app finds it within a minute
  or so.
- **A project can have folders some people cannot open.** An owner can put several folders in one project while a
  reviewer's Dropbox has only one of them. The reviewer works in that folder as usual. On their computer the app does
  not list, search or open anything in the others, and their assistant is told it cannot open those folders. Nor
  does it look for them under someone else's path, so a same-named folder of the reviewer's own is never read
  instead. A document from those folders opens only if a sealed copy of it is kept on their computer.
- **This limits which files each person can open, not what they see in the project.** Everyone on the project
  still sees its findings with their quotes, the names of its documents, its audit log and its sessions, including those
  from folders they cannot open. To keep a folder's work from someone altogether, put it in a separate project they
  are not on.
- **Folders added with an earlier version** are found the same way once the person who added the folder opens the
  app with this version. Until then, a teammate whose Dropbox keeps the shared folder elsewhere sees a note under the
  folder.
