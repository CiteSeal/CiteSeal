# 15. Limits and troubleshooting

## What the app does not do

The limits are grouped by subject. Each item names something the app does not do.

### Evidence and your files

- **Authenticate documents.** It reports signs worth following up; it cannot establish that a document, signature
  or picture is genuine.
- **Acquire files over 200 MB, other than Outlook data files.** The limit is 200 MB for every other kind of file, a
  video or a recording included. An Outlook data file (.pst, .ost) is acquired up to 50 GB, copied in a piece at a time,
  and read from that copy (see [chapter 14](14-file-types.md#outlook-data-files-pst-and-ost)). Every file downloaded
  from Dropbox, OneDrive or Box is copied in a piece at a time too, whatever its size. For any file copied that way,
  the app needs its size in free space where it keeps its copies, and 512 MB more. The automated checks list a file
  over its limit as larger than the limit, and opening one says so (see the table below).
- **Change your files.** In cloud storage the app adds only its own copies, in its `_CiteSeal` folder, including
  documents the assistant was asked to save (see
  [chapter 9](09-sources-and-cloud-storage.md#what-the-app-adds-to-your-storage)). It never replaces, moves or
  deletes a file. A folder on this computer gets only the documents the assistant was asked to save, as new files in
  its own `_CiteSeal` folder.
- **Verify OneDrive for Business fingerprints.** That service supplies its own kind of fingerprint, which the app
  records but does not yet check. The app's own fingerprint is still taken and checked.
- **Label or link folders.** The Files list shows files only, and labels and links are for files. A folder labeled in
  an earlier version of the app is left out of the list and its links.

### Kinds of file

- **Read chat exports other than WhatsApp's, OpenDocument text and presentations, or archives other than ZIP.** Each is
  acquired and given a fingerprint, but not read; a chat export in plain text (Slack, Teams and others) reads as plain
  text. The archives not read include .rar, .7z and .tar. Spreadsheets, Excel's and OpenDocument's, are read (see
  [chapter 14](14-file-types.md#spreadsheets)), and so are PowerPoint presentations (see [chapter
  14](14-file-types.md#powerpoint-presentations)) and ZIP archives (see [chapter 14](14-file-types.md#zip-archives)).
- **Open a document saved with a password to open without its password.** The app does not guess it. Enter it on
  the document screen, and every document of the project it opens is read from then on (see
  [chapter 14](14-file-types.md#documents-saved-with-a-password-to-open)). An Excel 5.0/95 workbook saved with a
  password to open is not opened even with its password.
- **Calculate a workbook's formulas.** The value the file last saved is read, with the formula beside it.
- **Read an Excel 2.x–4.0 workbook, or run or read a workbook's macros.** A workbook from before 1993 is acquired and
  fingerprinted but not read. A workbook's VBA macros are named but their code is not read, and nothing in a workbook
  is run (see [chapter 14](14-file-types.md#what-else-an-xls-gives)).
- **Show every picture in a HEIC file.** Only the main picture is copied to PNG for viewing (see
  [chapter 14](14-file-types.md#heic-photographs)); bursts and depth maps are not shown.

### Email, chats and archives

- **Tell whether a quoted email is what was sent.** The earlier messages of a thread are rebuilt from the text of the
  email that quotes them (see [chapter 14](14-file-types.md#threads)). The app counts a message once wherever it is
  found, by its sender, date, subject and opening words; two copies that differ in those are counted apart.
- **Read every message of a very large Outlook data file.** One file is read up to 50,000 messages, 20,000 characters
  of any one message's body and 50 million characters in all; its last page says what was left out (see
  [chapter 14](14-file-types.md#outlook-data-files-pst-and-ost)). Nor can it read a file saved with Outlook's "high"
  encryption, or a damaged one, or resume a reading that stopped part way: it starts again.
- **Read every WhatsApp export as a chat.** A chat of fewer than three messages, one whose lines are written in more
  than one form, or one whose times use words for AM and PM other than English's (am, a.m., a. m.) reads as plain
  text. Dates that could be day first or month first are not read when nothing in the chat tells which (see
  [chapter 14](14-file-types.md#whatsapp-chat-exports)). The export does not say whose phone it came from; two people
  saved under the same name are one sender to the app; and a file a chat names opens from the chat only when it is in
  the same ZIP archive or folder as the chat. A phone number counts as the same person only when it is written with
  its country code both times, or without it both times.
- **Unpack everything in a ZIP archive.** A file protected by a password, one over 200 MB, the files after the first
  5,000 or past 2 GB unpacked from one archive in all, the clutter a Mac adds, and a damaged file are listed but not
  unpacked, each with the reason. An archive inside three others is listed but not unpacked. An archive split across
  several files is not read (see [chapter 14](14-file-types.md#what-is-not-unpacked)).

### Scans and text recognition

- **Recognize text in languages other than English.** Text recognition (OCR) handles English only.
- **Read page numbers and captions without a mistake.** A page number at the foot of a scan is sometimes misread
  ("Page 00"), and a caption in two columns is read down one column and then the other, so its sentences can run
  together. The picture is the evidence; check the page against it.
- **Be sure a table read from a scan is right.** A table on a scanned page is written as a table from where its words
  sit, so a heading over two columns, two tables side by side, or a column OCR read badly can put a cell in the wrong
  place, and a short two-column list can be taken for a table. Check a figure against the picture before relying on it
  (see [chapter 14](14-file-types.md#tables-on-a-scanned-page)).
- **Read a handwritten number on a sticker.** A number written on an exhibit sticker is read as text, and often wrongly
  ("302" may come out "202") or not at all. Look at the picture before relying on it, have a model read the first page
  in the split review (see [chapter 3](03-files.md#having-a-model-read-the-titles)), or have a model read the page (see
  [chapter 14](14-file-types.md#when-ocr-was-unsure-of-a-page)). A document split from a file takes its title from such
  a sticker, so check each title against the page and rename it.
- **Read handwriting into quotable text with certainty.** A
  [formatted transcript](14-file-types.md#formatted-transcripts) can be quoted, but it is the model's reading; check
  it against the original. See [chapter 14](14-file-types.md#handwriting).
- **Know where a file's documents begin from how the pages look.** A PDF that holds several documents is split
  from the text that was read: exhibit stamps, bookmarks, pages that repeat the same short text and, weakly, a change of
  page kind or size. It can miss a document inside a longer one, or propose one where there is none. Check each
  proposal against the pages before you split (see [chapter 3](03-files.md#files-that-hold-several-documents)).
- **Split a file that is not an original PDF.** Only an original PDF that is not protected with a password can be split.
  A copy the app made, a picture, a Word document and a protected PDF cannot. Documents may not overlap one another, and
  the page CiteSeal adds to an exported PDF is never in one. Files attached inside a PDF are listed by name but not
  unpacked, so they are not offered as documents. A part shows its file's reading while
  that reading is kept on this computer, so reading the file again changes the part's words too. When the file's reading
  is not kept here, the part opens from the copy of the reading that the app keeps beside the part (see
  [chapter 3](03-files.md#what-a-part-is)).

### Highlights, video and sound

- **Highlight words on a picture, or highlight video.** A scanned PDF can be highlighted by recognized words or by
  drawing an area; a picture file (JPEG, PNG) by drawing an area only (see
  [chapter 4](04-highlights.md#highlighting-and-commenting)). A video is reviewed by capturing frames.
- **Quote an area in a finding.** A finding quotes words, and an area highlight has none. On a video you capture
  frames and put notes on the picture; a frame cannot be quoted in a finding.
- **Watch a whole video for you.** The assistant samples frames. You can play a video yourself and capture frames
  (see [chapter 3](03-files.md#reviewing-a-video)).
- **Tell speakers apart, or hear anything but speech.** A speech transcript (see
  [chapter 14](14-file-types.md#speech-in-recordings-and-video)) writes out what is said and when, not who said it,
  and nothing about tone, music or other sounds. It can mishear, so the recording stays the evidence.

### The assistant and AI models

- **Make a provider read what its filter refuses.** Some providers refuse pages for their content (Qwen, Azure OpenAI,
  OpenAI). The app does not reword or slip text past a filter: it leaves the pages out, lists them as not read, and has
  another model read them only if you chose one (see
  [chapter 13](13-ai-models.md#when-a-provider-refuses-what-it-is-sent)).
- **Take unlimited steps on one message.** The assistant takes at most 200 steps (each a call to the AI model) per
  message. At that point it pauses and shows **The assistant has paused** with **Keep going** and **Stop here**.
  **Keep going** sends a message asking it to carry on where it left off.
- **Keep every page in the model's view for a whole long session.** When a session grows too long for the model, the
  earlier part is replaced, for the model only, by a summary it wrote; the session itself keeps everything. See
  [chapter 2](02-projects-and-sessions.md#long-sessions).
- **Run unlimited helpers.** When the assistant hands tasks to helpers, four work at the same time and the rest wait
  their turn. Each helper takes up to 200 steps before it asks you whether to go on (see
  [chapter 2](02-projects-and-sessions.md#delegated-tasks)).

### Findings, chronology, tables and people

- **Answer a review table's question from more than one document.** Each cell is answered from its own row's
  document only. A question that needs two documents together (a lease and its amendment) is a finding, which can
  quote both.
- **Spot contradictions in the chronology by itself.** The app marks only long stretches with nothing on record.
  When documents disagree about an event, the assistant is told to add each version and record a finding quoting
  both; read the chronology yourself for the rest.
- **Read a date written any other way in the chronology.** Dates are typed as `2019`, `2019-03`, `2019-03-04` or
  `2019-03-04 14:30`, so 03/04/2019 can never be read as the wrong day.
- **Change a fact's quotes.** A fact's quotes cannot be changed after it is saved; add a new fact instead.
- **Tell people apart by anything but their names.** Who's who joins the chronology's facts to an entry by name
  alone. Two different people with the same name need different written names (add a middle initial or the role),
  and a name added to the wrong entry moves its facts there until it is removed.

### Teams, sharing and cloud storage

- **Let several people write in one session at once.** A session belongs to the person who started it, and
  teammates watch it live. If the starter shares it with owners and reviewers, they can all send in it, but the
  assistant answers one message at a time (see
  [chapter 10](10-teams.md#sharing-a-session-with-owners-and-reviewers)).
- **Update everything on every teammate's computer instantly.** Typing and the assistant's answer arrive live. Where
  the workspace server sends [notifications](10-teams.md#notifications) (CiteSeal Cloud does not yet), new projects,
  findings and people appear at once; otherwise within about 20 seconds.
- **Change a project's key when someone is removed.** They keep the project key their computer already had. Only a
  shared session gets a new key, on its next turn.
- **Create a workspace on CiteSeal Cloud without an access code.** A code is needed while it is open by invitation.
- **Sign in to CiteSeal Cloud with your usual work account** (single sign-on). It is not offered yet.
- **Send notifications from CiteSeal Cloud.** It does not yet send the notices that produce
  [notifications](10-teams.md#notifications).

### Exports and copies

- **Reproduce a document's layout in a
  [frozen copy](03-files.md#frozen-copies-of-text-documents).** It carries the text only. For a scan, a
  [formatted transcript](14-file-types.md#formatted-transcripts) keeps headings, lists and tables.
- **Save documents in other formats.** The assistant saves what it wrote as Markdown, or a spreadsheet as an Excel
  workbook; not as Word or PDF.
- **Include captured frames in exports.** Frames captured from a video, with their comments and notes, are in the
  audit log and on the Files tab, but not yet in the PDF report or the JSON export (a data file that other software
  can read).

## Troubleshooting

| What you see | Likely cause and what to do |
|---|---|
| The app quits at start with "Secure storage unavailable" | Your computer's own password store (Keychain on a Mac, Credential Manager on Windows) is not available. Unlock or enable it and start again. |
| You closed or quit CiteSeal, and its icon is still in the menu bar or notification area | That is expected: closing the window or quitting from the app menu keeps the app running in the background, so the assistant can finish what it is answering. Click the icon and choose **Quit CiteSeal** to end it ([chapter 1](01-getting-started.md#closing-and-quitting)). |
| Opening CiteSeal again shows the window you already had | Only one copy of the app runs at a time, since two would overwrite each other's work. Opening it again brings back the copy that is running. |
| Saved access keys are gone and have to be entered again | The **CiteSeal** entry in your computer's password store (Keychain on a Mac, Credential Manager on Windows) was deleted, or the app's data was copied from another computer. The app locks saved keys with that entry and cannot read them without it. Enter the keys again under **Settings › AI models** and sign in to cloud storage again. |
| "CiteSeal could not open its data" at start | The folder the app keeps its work in could not be opened: the disk is full, the folder is not writable, or another program has it locked. The message says which. Fix that and start again. |
| "CiteSeal stopped" | The part of the app that holds your work and runs the assistant ended unexpectedly. Everything already saved is kept. Start the app again; if it keeps happening, report it with the code the message gives. |
| "That password does not open this document. Check it and try again." | The password typed on the document screen is not the one the file was saved with. What you typed stays in the field; correct it and press **Open**. Passwords are case-sensitive. |
| A document asks for a password a teammate already gave | Passwords stay on the computer they were typed on and are not shared through the workspace server. Enter it once on yours (see [chapter 14](14-file-types.md#documents-saved-with-a-password-to-open)). |
| A document in a shared project "cannot be opened" | Your own Dropbox or OneDrive account is not connected, or has not been given access to the project's folder. You can still read the findings, quotes, sessions and log. Ask whoever shared the project for access to the folder, then connect that account under **Settings › Cloud storage**. The same message appears if the file was moved or deleted where it is stored. |
| **Save and test** fails for a model | Wrong access key, wrong address for the model, or a model name the access key cannot use. Use **Show available models** to pick a valid name. |
| A helper or the assistant seems stuck on one step | Each helper shows how long it has been on its current step, counting every second. A model can take minutes to answer. If the model says it is busy or rate-limited (the provider is refusing requests for a while because too many were sent), the app waits as long as the model asks, or a little longer each time, and asks again. If it stays busy after several tries, the step ends with the model's error; try again later or choose another model. |
| A step marked **not sent · refused by the provider**, or "…'s content filter refused what it was sent" | The model's provider screened the text and refused it for its content. The assistant went on without it and says which pages were not read. To have them read, choose a model from another provider and ask for those pages ([chapter 13](13-ai-models.md#when-a-provider-refuses-what-it-is-sent)). |
| "The connection to the model's service dropped before its answer was complete" | The network went away while the model was answering: the computer changed Wi-Fi network, a VPN reconnected, or the provider closed the connection. The app had already sent the step again twice. Steps already taken, and anything the assistant or its helpers recorded, are kept. Check the connection, then send a follow-up such as "carry on". |
| "Pages 3 to 5 overlap “…”, already made from pages …" when splitting a file | A document made earlier from some of those pages already exists, and documents may not share a page. Open it from **Documents in this file**, or choose pages that are in no document yet. |
| "… is encrypted, so its pages cannot be copied out faithfully" when splitting a file | Only a PDF that is not encrypted can be split. Save an unencrypted copy, add it to the folder and split that. |
| A long scan takes a long time to open, and is listed at the bottom of the sidebar meanwhile | Every scanned page is read by text recognition, one to two seconds a page, so 1,000 pages take about half an hour. The list shows how many pages are read. If you close the app, the reading goes on from where it stopped the next time the document is opened ([chapter 14](14-file-types.md#text-read-by-ocr)). |
| A scan whose pages look right on the screen, but whose text version is nearly empty, or a page picture the assistant describes as black, or a formatted transcript page that says "no transcript came back" | Some scans store each page's ink as a stencil (often JBIG2), with no background of their own. Earlier versions of the app did not read those pages with text recognition and showed them to models as black pages. Press **Read again with text recognition** on the document, then make its formatted transcript again. |
| "Text recognition has not read pages 301–…" beside a scan, or the assistant says pages were not read by text recognition | The document was read by an earlier version of the app, which stopped at 300 pages; those pages show the file's own text, which can be wrong or empty. Press **Read again with text recognition** to read every page. |
| The Files tab counts fewer files than the folder holds, "· 119 text copies" | Plain-text copies of other files (same name with .txt, and words that agree) are listed under their originals and counted apart. They are still files of the project ([chapter 3](03-files.md#text-copies-in-your-folders)). |
| A .txt file with another file's name is not listed under it | Its words do not agree with the other file's well enough: one of them has not been read yet, or they are different readings, for example when the app's text recognition read a page upside down. Open both and compare. |
| The review of a file says "Nothing in the text shows where one document ends and the next begins" | The text gives no sign of where documents change, so the whole file is shown as one document. Split it at the pages you know with **Split at a page…**. |
| The assistant replies but never opens anything | The model cannot use the app's tools to open documents (it lacks "tool calling"). Choose a different model. |
| "Looked at picture" fails | The model or its provider does not accept pictures. Use a model that can read pictures ("vision") for that session. |
| The browser sign-in to a storage service ends with an error | The settings your organization registered with Dropbox or Microsoft for the app (the redirect address or permissions) do not match [chapter 9](09-sources-and-cloud-storage.md). |
| "… is 350 MB, larger than the 200 MB the app can acquire for this kind of file" | The file is over the 200 MB limit and cannot be opened in the app. If only part of it matters (one chapter of a long video, say), save that part as a file of its own in the project's folder and open that. |
| "… is 60 GB, larger than the 50 GB the app can acquire for this kind of file" | An Outlook data file is over the 50 GB limit. In Outlook, export the folders you need to smaller data files, add those to the project's folder and open them. |
| "There is not enough free space on this computer to acquire … : the app needs … where it keeps its copies, and … is free there. Free some space, then try again." | A file from Dropbox, OneDrive or Box (or an Outlook data file over 200 MB) is copied into the app a piece at a time before it is read, and the disk the app keeps its copies on has too little room for it and 512 MB more. Nothing was kept from the attempt. Free the space it names (or less, if the message says the disk filled up while copying), then open the file again. |
| "… is not an Outlook data file: it does not begin as a .pst or .ost file does" | The file is named .pst or .ost but is something else, or is damaged at its start. It stays acquired and fingerprinted. |
| "… is protected with Outlook's "high" encryption, which the app cannot read" | Open the file in Outlook and export the folders you need to a new .pst file, which Outlook saves without that encryption, then add that file. |
| A page headed "About this mailbox (written by the app, not part of the file)" at the end of an Outlook data file | The app says there what it did not read: messages after a limit, items an offline file (.ost) lists but does not hold, items that could not be read. See [chapter 14](14-file-types.md#outlook-data-files-pst-and-ost). |
| A large Outlook data file takes a long time to open, and is listed at the bottom of the sidebar meanwhile | Its messages are read one by one; the list shows how many. A file over 200 MB is copied in first, which for a file in cloud storage takes as long as downloading it. If you close the app, the reading starts again the next time the file is opened. |
| "… A file over 200 MB is read only from the copy on disk, by the reader for its kind … and cannot be read whole for this" | Something was asked of a large Outlook data file that only works by reading a file whole, such as the assistant's report of a file's stored details. Read its messages instead: open it, or ask the assistant to read or search it. |
| "is outside the folder this source is limited to" | The assistant tried to reach a file outside the project's folder. Add that folder as a source if it should be in scope. |
| A highlight or quote on a word that is now read differently | A scan read by OCR is read again only when you press **Read again with text recognition**, and the app may then read a word differently than it did. A highlight or a finding made earlier keeps the words it was made with, and stays on record, with its comment. For what to do, see [When a scan is read differently](#when-a-scan-is-read-differently). |
| A finding was not recorded: "citations could not be verified" | The quote was not word for word on that page. The assistant normally re-reads and tries again; if not, ask it to. |
| "no longer matches its recorded SHA-256" | The stored copy of a document on this computer was damaged or changed. Do not rely on it; acquire the file again and keep the audit entry. |
| A video "could not be decoded on this computer" | Its encoding is not supported here. The details stored inside the file (such as its author, dates and the software that made it) can still be read; convert a copy outside the app if you need to see frames, and note that the copy is not the original. |
| "The speech model could not be downloaded" | The first speech transcript needs an internet connection to fetch the speech model from huggingface.co. Check the connection, or a firewall that blocks that site, and try again; files already fetched are kept. On a computer that must stay offline, open **This computer has no internet connection?** in the dialog and copy the files it lists into the folder it names. |
| "The sound … could not be read on this computer" | The file has no soundtrack, or its sound is in an encoding the app cannot unpack. MP3, WAV, M4A, AAC, OGG, Opus and FLAC recordings and the soundtracks of MP4, MOV and WebM videos work. |
| "The search model could not be downloaded" | Turning on search by meaning needs an internet connection the first time, to fetch its model from huggingface.co. Check the connection, or a firewall that blocks that site, and press **Turn on** again; files already fetched are kept. |
| "Groq did not write out the speech (401 …)" (or DeepInfra, OpenRouter) | The provider refused a piece of the recording. 401 means the access key for that provider was wrong or revoked: fix it under **Settings › AI models**. 413 means the piece was too large, which should not happen; report it to whoever supports your installation. Other codes come from the provider itself; try again later, or choose **On this computer**. |
| "The speech recognizer ran out of memory or crashed" | The recording is too long to unpack at once on this computer. Split it into parts of an hour or so and transcribe each. |
| "Only the person who started this session can add to it" | In a shared workspace, start your own session instead. |
| "Verify …'s computer first" when adding someone to a project | Their computer's code has not been confirmed on yours. Ask them for the code under Settings › Workspace server and tick it under Settings › Team. |
| "has not joined from a computer yet" | They were invited but have not used their link. Add them to the project after they join. |
| "This invite link is not valid" | It was used already or is more than seven days old. Ask for a new one. |
| "The end of the invite link (after the ".") is cut short or changed" | The link came with the key to its workspace's AI model setup, and part of that key is missing. Copy the whole link again. |
| A red bar: "The workspace server refused the request while …" or "Something went wrong on this computer while …" | Bringing the shared workspace up to date stopped at the step the message names. "Refused" gives the server's own reason; "on this computer" means the app itself failed. For what to do, see [When the workspace cannot be brought up to date](#when-the-workspace-cannot-be-brought-up-to-date). |
| "The server's log for this project does not check out" | What the server sent does not match its own chain: each entry carries a fingerprint of the one before it, so a changed or deleted entry shows. Nothing from it was accepted. Tell whoever runs the server; do not rely on newer shared entries until it is explained. |
| A shared project says it is waiting for its key | A teammate who has the project needs to verify your computer and open their app. |
| "has changed at its source since it was acquired" | The file is no longer what was fingerprinted. Open it again to record the current version; the earlier record stays. Turn on **Keep a sealed copy of every document opened** ([chapter 12](12-audit-evidence-and-export.md#no-copies-are-kept-unless-you-ask)) if you need originals preserved. |
| "not found in the folders chosen" when moving a project to the team | A document on record is not in the cloud folder you chose, or its copy there differs from what was reviewed. Copy the original there, or tick **Leave these behind**. |
| "The move has started but not all of it has reached the server yet" | The connection dropped during a move. Press **Move to the team** again when you are back online; nothing is sent twice. |
| Verify reports a broken audit chain | An entry was altered or removed outside the app. Treat the log from that entry onward as unreliable and keep the file as it is for examination. |

### When a scan is read differently

This goes with the row "A highlight or quote on a word that is now read differently" in the table above.

If OCR now reads one of those words another way, the highlight may not be drawn on the page where it was, because its
words are no longer there. Select the words again as they are now and make a new highlight, and ask the assistant to
record the finding again, which checks the quote against the page as it reads now. The earlier ones stay, so the change
is on record. A text version made by the earlier reading is checked against the words it holds.

### When the workspace cannot be brought up to date

This goes with the red bar in the table above: "The workspace server refused the request while …" or "Something went
wrong on this computer while …".

You keep seeing the last copy fetched, and what you do is sent later. Press **Retry**. If it keeps happening, the app
writes each different failure once, with technical detail, to `sync-errors.log` in the app's data folder
(`~/Library/Application Support/CiteSeal/data` on a Mac, `%APPDATA%\CiteSeal\data` on Windows); send that file to
whoever supports your installation. It holds nothing from your documents.
