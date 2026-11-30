# 3. Where your documents are: this computer or cloud storage

A project reads documents from folders you add to it. A folder can be on this computer or in Dropbox or OneDrive,
and one project can have several of either kind.

## A folder on this computer

Choose **A folder on this computer** and pick the folder. That is all: there is no account and nothing to register.

- Files are read where they are. Nothing is uploaded, moved or changed.
- The assistant can reach only what is inside that folder.
- Each file it opens is given a fingerprint (a SHA-256 code that changes if a single character of the file changes)
  and recorded as evidence, like a cloud file. No second copy is kept unless you turn on sealed copies (see [chapter 6](06-findings-evidence-audit.md)).
- The app tells versions of a file apart by its size and the time it was last changed. If the file changes on disk and is opened again,
  a new evidence record is made and the earlier one is kept.
- Local folders are not available in a shared workspace, because teammates could not open them.

## Cloud storage

The app reads documents from Dropbox and OneDrive. It never edits, replaces, moves, renames or deletes
anything there. It does add files of its own, in one folder, described next.

### What the app adds to your storage

Some documents the app makes itself from yours: a **frozen PDF** of a text document (a frozen copy: a PDF the app makes of a document so its pages, and your
highlights on them, stay fixed), the **text read by OCR** (text recognition: the app reads the printed text in a
picture or scan) or written out by a model from a scan or handwriting, a **frame captured from a video**, and a **document the AI
assistant wrote** in a session and was asked to save, such as a timeline (see
[chapter 4](04-projects-and-reviews.md#saving-what-the-assistant-wrote)). Each is saved as a new
file in a folder named `_CiteSeal`, directly inside the folder you gave the project. They are kept with the
documents they came from, and in a shared project your teammates' apps read the same copies from there.

- **Only that folder, only new files.** A copy is named after the app's record of the original document, for example
  `ev_3f2a… P001.pdf.frozen.pdf`. If a file of that name is already there it is left as it is. A document the
  assistant saved is named after its title instead, with " (2)" and so on added if that name is taken.
- **Nothing else is touched.** The part of the app that saves these can create a file in `_CiteSeal` and read one
  back. It cannot replace, change, move, rename or delete, there or anywhere else, and every request it makes is
  checked against that rule before it is sent.
- **The AI assistant can only add new files there.** Its tools read your storage through a separate part of the
  app that can only read, and only in ways the app allows. When the assistant freezes or
  transcribes a document, or saves a document it wrote, it is the app that saves the result, under a name the app
  chooses, in that folder, through the same create-only code. The assistant cannot change, replace, move or delete
  any file.
- **The folder is passed over when reading.** It is not listed, searched or opened as documents, so a copy is never
  taken for an original.
- **It is recorded.** Each save is an entry in the audit log (`evidence.save_derived`) with the file's name and
  fingerprint. A copy read back is checked against that fingerprint and refused if it differs.
- **You can see them in the app.** The **Sources** tab lists, under each folder, the files the app made from what
  is in it: what each one is, the document it was made from, its SHA-256 and when it was made. Click one to open it.
- **A folder on this computer gets only the documents the assistant saved.** These go, as new files, into a
  `_CiteSeal` folder the app makes inside that folder; a name already taken there gets " (2)" added, so nothing is
  replaced. The app's other copies of files in a local folder stay in its own storage.

Dropbox and OneDrive do not offer permission to "add files only", so the app has to ask for permission to read and to
write. What keeps it to the above is its own code, not the provider. You can delete the `_CiteSeal` folder at any
time; the app keeps its own copy of each file it made.

**If you connected an account before this was added,** that sign-in allows reading only. The app keeps working, and
keeps the copies it derives on this computer. To have them saved beside your documents, disconnect the account
under Settings > Cloud storage and connect it again.

### Dropbox and OneDrive: just sign in

If the chooser shows **Ready to connect** under Dropbox or OneDrive, there is nothing to set up: choose it, press
**Sign in**, and approve the request in your browser. It asks to read your files and to add files (see above for
what it adds). Dropbox or OneDrive shows the request as coming from the CiteSeal app.

- The sign-in is stored on this computer only. Files are fetched from Dropbox or OneDrive straight to this computer;
  nothing passes through CiteSeal's servers.
- Your organisation may block apps it has not approved. If Dropbox or OneDrive says the app needs an administrator's
  approval, ask them to approve it, or use your organisation's own registration as described next.
- To use your own registration anyway, choose **Use your organisation's own app registration** on that screen. An
  ID you enter is used instead of the built-in one for new sign-ins; accounts already connected keep working.

If the chooser shows **Needs a one-time app registration**, this copy of the app has no built-in registration for
that provider.

### Registering your organisation's own app

Without a built-in registration, Dropbox or OneDrive needs an "app registration": a record, owned by your
organisation, that tells the service which app is asking for access. This is a one-time task, usually for an
administrator. **Settings > Cloud storage** shows step-by-step instructions for each provider with the values to
copy. In short:

| Provider | What to create | Permissions |
|---|---|---|
| Dropbox | A scoped app | `files.metadata.read`, `files.content.read`, `account_info.read` |
| OneDrive | A Microsoft Entra ID app, platform "Mobile and desktop" | Delegated `Files.Read.All`, `User.Read`, `offline_access` |

Both use the redirect address `http://localhost:47823/oauth/callback`: the address on this computer where your
browser hands the sign-in back to the app.

The services' settings pages change; if a step in the app does not match what you see, the names above are what to look for.

### Connecting

1. Choose **A folder in cloud storage** when adding documents, or go to **Settings > Cloud storage**. Choose the provider and, if it asks for them, enter the values from its registration.
2. Press connect. Your browser opens the provider's sign-in page.
3. Sign in and approve. The browser hands control back to the app.

The connection appears in the list with the account it belongs to. You can connect more than one provider.
Removing a connection deletes the stored sign-in from this computer; it does not affect files or evidence already
acquired. The app asks you to confirm before it disconnects.

### What the app can see

Connecting an account lets the app read what that account can read. A project narrows this: each project source is
one folder, and the assistant cannot list, search or open anything outside it.
