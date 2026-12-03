# 4. Projects and sessions

A **project** is one matter: a name, a description, one or more folders of documents, and the sessions, findings
and evidence that belong to it.

## Creating a project

Press **New** beside Projects in the sidebar, or use the second step on Home.

- **Project name** is the only thing you must fill in.
- **What is this review about? (optional)** is given to the assistant as background, so say what you are looking
  for. You can leave it empty and add it later.

The project is created empty. You add its documents next.

## Editing or deleting a project

A project's actions are in the **⋯** menu at the top right of the project, and in the **⋮** menu that appears
beside it in the sidebar when you point at it. **Edit project** changes the project's name and its description. The change is recorded in the audit log.

An owner also sees **Delete project…** in that menu. After you confirm, the app deletes the project's sessions, findings,
notes, labels, evidence copies and any files uploaded into it. In a shared project it is deleted from the team
workspace for every member. This cannot be undone, so export the review first if you may need it.

Deleting a project does not touch the folders it reviewed, on this computer or in cloud storage. The audit log keeps
its entries about the project, so the chain still verifies, and adds one recording the deletion.

## Sources

The **Sources** tab lists the project's folders. A new project offers two choices there: **A folder on this
computer** or **A folder in cloud storage** (see [chapter 3](03-cloud-storage.md)). **Add a folder** adds another
of either kind.
For a folder in Dropbox or OneDrive, **Open in Dropbox** (or OneDrive) beside it opens the folder on
that service's website in your browser.
Removing a source stops the assistant reaching that folder; documents already acquired keep their evidence records and fingerprints. The app asks you to confirm first.
Adding or removing a folder updates the file list on the Files tab and the documents a
[review table](06-findings-evidence-audit.md#choosing-the-documents) can ask about straight away.

### When a cloud folder has moved

If a project's documents are no longer where the app last found them, point the folder at its new place
instead of adding it again. This covers two cases:

- **The folder was moved within the same account.** Click **Folder moved…** beside it and open the folder where
  the documents are now.
- **The account is not connected on this computer.** You signed out, or you are on a new computer. The folder
  shows a notice that its Dropbox (or OneDrive) account is not connected. Click **Reconnect Dropbox and
  find the folder…**, click **Connect Dropbox**, sign in (a new sign-in is fine), then open the folder where the
  documents are now.

Click **Check the documents**. The app reads every file in the folder you chose and finds each document on
record by its fingerprint, not its name, so a renamed file is still found. Before anything changes, it shows you:

- the documents found with the same fingerprint, and where each one is now;
- the documents with a file of the same name whose content is different. These are not taken for the document on
  record;
- the documents not found at all.

Click **Point the folder here** to apply it. The folder and every document found are pointed at their new place.
Their fingerprints are never changed, and each document is checked against its fingerprint again whenever it is
read. A document that was not found keeps its evidence record and its findings; its record still names where it
was. If none of the documents on record are in the folder you chose, nothing is changed.

The project's log records the change: the folder's old and new account and location, each document re-pointed
with where it was and where it is now, and each document not found. In a shared project your teammates see the
new location; each of them still opens the folder with their own account.

You choose a folder with the same service the documents came from. To use documents copied to another service,
add that folder as a new source.

## Starting a session

Open the **Sessions** tab and press **New session**.

![Starting a session](../screens/new-review.png)

The message box is at the bottom, the same in a new session and a running one. Inside it, from left to right:

- **+** adds files from this computer to the project (see "Adding files" below).
- **The model's name** opens the model menu (see "The model menu" below): the provider (the company or service that runs the model) at
  the top, its models,
  and how hard the model thinks. The button shows the model and its thinking level, for example
  "deepseek-v4.1-flash-1017 · thinking low". Models that cannot hold a conversation (for example those that only handle speech or images) are
  left out. You can change model between messages; each answer records which model gave it. If a provider's list
  cannot be fetched, the menu shows the model you set it up with.
- **Send** (or Enter). While the assistant is working, **Stop** appears beside it, and Send queues your message
  instead: it waits in a numbered list above the box and goes out when the answer is finished, then the next, in
  order. Remove one with its ×. After you press Stop, the queue pauses; **Send now** sends it on.

Pick one of the suggested questions in the middle of the screen or type your own. Good first questions:

- "List every document in this project with a one-line description of each."
- "Find clauses about renewal or termination and record a finding for each, with citations."
- "Make a table of the leases in the Leases folder: when each ends, the monthly rent and the governing law." (The
  assistant sets up the table on the Review tables tab and then fills it; see
  [chapter 6](06-findings-evidence-audit.md#review-tables).)
- "Build a chronology of the events in these documents." (Each event goes on the Chronology tab with its quote; see
  [chapter 6](06-findings-evidence-audit.md#the-chronology).)
- "Flag anything that is inconsistent between documents: amounts, dates, names or signatures."

A new session is named at once from its first message, and the model you chose is then asked for a better title
of a few words. That request carries only your first message and goes to the same model as the session. It is
not written to the audit log, because the session's first logged call sends the same message. If it fails, the
first name stays. Two sessions in a project never
share a name: a repeat gets a number, as in "Check the payment notice (2)". The session list shows the model under each name; the model
that answers your next message is the one in the message box.

While the assistant answers, the session follows along at the bottom. Scroll up to read something earlier and it
stays where you are; a round button with a down arrow appears at the bottom of the session, and turns into **New
messages** when more has come in. Click it, or send a message, to go back to the latest. Opening a session, or coming back to the app from another
window, always shows the latest message.

**The model menu.**

![The model menu, with the Thinking slider](../screens/model-menu.png)

Click the model's name in the message box. The provider you are using is at the top; click it
to switch to another one you have connected. Below it are the models that provider offers, with a search box and a
**Vision** mark on models that can read pictures. At the bottom, the **Thinking** slider runs from no thinking to the
most the chosen model does, with only the levels that model takes in between. The levels follow the company that
made the model, wherever it is hosted: a DeepSeek V4 model offers Off, Low, High and Max whether you reach it through
DeepSeek, Alibaba Cloud or DeepInfra. Claude Sonnet 5.5 has Off, Low, Medium, High, Extra high and Max; Qwen models
Off, Low, Medium and High; gpt-oss Low, Medium and High; GLM-4.6 to 5.2, Kimi K2.5 and MiniMax M3 only Off and High.
A model that cannot stop thinking, such as Claude Opus 5.5 or Kimi K3, starts at its lowest level; one with no levels
at all (GLM-5.3, Kimi K2 Thinking, MiniMax M2) shows **Always on**, and one that does not think shows **None**. Your choice is remembered on this computer; when you
switch to a model without that level, the nearest one it has below it is used. Tidying a transcript the model wrote of a scan always runs with
the least thinking the model allows.

**What the model wrote while thinking** is kept with its answer and written in full to the audit log with each
response, with its length and fingerprint (a SHA-256 code that changes if a single character changes), where the provider returns it. Claude returns a summary of its
thinking, not the whole of it; most services that run openly published models return the full text; OpenAI returns none.

In the session, that thinking appears above the answer under **Thinking**, closed. While the model is still
thinking the line reads **Thinking…** with its latest line beside it; click it to open the whole of it, as it is
written and afterwards. Teammates watching the session live see it too.

Once a step is done, the line says how long the model thought, for example **Thought for 14s**. Where its thinking
came encrypted there is nothing to open, and the line only gives the time. Each step the assistant took (each opened
document, each search) shows on the right of its row how long it took; hold the pointer over it to see when it
started. Sessions from before this was recorded show no times.

## Questions from the assistant

Before it starts reading, and whenever a decision is yours to make, the assistant asks you questions: what the
session is for, which folders, people and dates are in scope, what counts as a finding, how deep to go, how you want
the answer. Expect several rounds at the start of a session; each answer is one less thing it has to guess.

![The assistant's questions, each with choices and room for your own words](../screens/ask.png)

The questions appear as a form in the session. For each one, click a choice (or several, where the question allows
it), type an answer in your own words, or both, then press **Send answers**. A question you leave empty is left to
the assistant's judgment, and it will tell you what it assumed. You can also ignore the form and type a reply in
the message box.

Your answers are sent as a message of yours, so they are part of the session and the audit log. Once sent, the form
stays in the session as a record, with the answers you chose marked; the message itself is not shown again below it. To cut the
questions short, tell the assistant to use its own judgment; it will carry on and state its assumptions.

In a teammate's session you see the questions but cannot answer them.

## Adding files

Press **+** in the message box to add files from this computer to the project. They are copied into the app's own
folder on this computer and go nowhere else: not to cloud storage and not to a workspace server. They appear under
**Sources** as "Files added to this project", and the assistant can read them like any other file. If the model is a
public one, what the assistant reads from them is sent to that model, as with any document.

## Reading a session

![A finished session: the steps the assistant took, then its answer](../screens/review.png)

Each step the assistant takes is shown as a line you can expand: the folder it listed, the document it opened, the
picture it looked at, the finding it recorded. Its answer follows. You can ask follow-up questions in the same
session; it keeps what it has already read, until the session grows too long for the model (see
[Long sessions](#long-sessions)).

The assistant is told to answer briefly and plainly, and to stop once the question is answered. If you want more
detail, ask for it. It names what it does the way the app does ("file labels", "highlights", "a frozen copy"); if
it uses one of its internal tool names anyway, the app shows the plain name instead. The exported report keeps its
answers exactly as it wrote them.

Each session is listed on the left with its model and start time. Sessions are kept; nothing is overwritten.

### Following the assistant while it works

While the assistant works, a line with a turning seal at the bottom of the session says what it is doing: which
step of the current batch it is on (for example "Step 4 of 6: opening document"), or that it is thinking, writing
its answer, or waiting for the model, with the seconds since it last did something. Each step fills in its document
name as soon as that step finishes, without waiting for the rest of the batch.

If the model's service says it is busy or has had too many requests, the app waits and asks again, up to five times,
before the step fails. It waits as long as the service asks, up to two minutes, or a little longer each time.

If the connection to the model drops partway through a step, as when your computer moves to another Wi-Fi network or
a VPN reconnects, the app takes away what it had shown of that step's answer, waits a few seconds and sends the step
again, up to twice. Each try is in the audit log.

You do not have to watch. Closing the window, or quitting from the app menu, leaves CiteSeal running in the menu bar
or notification area, and the assistant finishes its answer there. The session shows it when you open the window
again. Only **Quit CiteSeal** from that icon stops it ([chapter 1](01-getting-started.md#closing-and-quitting)).

### Delegated tasks

For a large job, such as going through every contract in a folder, the assistant can hand self-contained parts of
it to helpers. A helper is a fresh run of the same model with the same tools, started from a brief the assistant
writes: it reads, searches and records findings and highlights like the assistant does, but it cannot hand work on
to helpers of its own. Four helpers work at the same time; when the assistant hands over more, the rest wait their
turn and each starts as soon as one finishes. Each helper has up to 40 steps; one that runs out writes a report of what it got
done and says the task may be incomplete.

In the session this shows as a step named **Delegated a task**, with the task's title. While the helper works, the
row says which step it is on, what it is doing, and for how long, counting up every second ("step 4 · reading pages
0:12", "step 5 · waiting on the model 2:41"); point at it to see how long the helper has been on the task. Some
models take minutes to answer a single step, so a clock that keeps counting means the helper is waiting, not stuck.
A task handed over while four helpers are already at work says **queued · starts when a helper is free**, with an
empty dot, and starts as soon as one finishes. The line under the answer counts them all, for example "4 helpers at
work · 4 queued · 1 of 9 done". Once a helper is done, its row says how many steps it took and how long, and whether
it stopped at its step limit or failed. This shows as soon as that helper is done, while the others are still at work,
and is there when you come back to the session from elsewhere in the app. Open the row to see the brief, each step the helper took (with a link to each document it
opened), the questions it asked and their answers, and its report.

When the brief leaves something open that changes the work, such as which of two documents is meant, a helper can
ask (up to three times). The question goes first to the assistant, which answers from what it knows of the session;
the row says **asking the assistant** meanwhile. If only you can settle it, the question appears under the
helper's row with a box for your answer, the row says **waiting for your answer**, and that helper waits while the
others carry on. Write your answer and press **Send to the helper** (or Enter). Stopping the assistant ends the
wait.

When the helper is done, the assistant receives
only its report: what it established, with document names and pages, the findings it recorded and what it could
not do. The helper's own steps and the pages it read are not sent to the assistant, which keeps a long session from
filling up. They are kept with the session: every one of them is in the audit log, and the assistant can look them
up word for word when it needs a detail the report left out, the same way it looks back in a summarized session
(below). Stopping the assistant stops its helpers too.

### Long sessions

Every call to the model carries the whole session: your messages, its answers and the text of every page it has
read. A long session outgrows what a model can take in at once. Before that happens, the app asks the model to
write a summary of the session so far: what you asked for, which documents and pages it has read, what they
established, what is on record and what is still open. From then on the model is sent that summary and whatever
follows it, in place of the earlier conversation.

The summary does not travel alone. With it the app sends two things the model did not write: every message you
wrote earlier in the session, word for word, and a list from the app's own records of the documents the session
opened, the pages returned from each, and the findings it recorded with their status now. Your instructions and
that list therefore do not depend on what the model's summary kept. Both are shown under the summary when you open
the line that marks it, and both are in the exported report.

Nothing is removed from the session. Every message, step and answer above stays on screen, in the exports and in
the audit log. A line reading **Earlier conversation summarized for the model** marks the place; click it to read
the summary the model works from.

After that line the model no longer has the text of the documents it read before. It is told so, and told to read
a page again before it quotes it or records a finding from it, so expect it to reopen documents. Quotes in
findings are still checked against the stored page text.

The assistant can also look back. When the summary leaves out something it needs, such as your exact instruction or
a passage it read, it searches the earlier part of the session for the words and reads that message again, word
for word. It can narrow the search to your messages, its own, what one of its tools returned, or the work of its
[helpers](#delegated-tasks), which it can search whether or not the session has been summarized. This shows in the session as a step named **Looked back in this session** and is written to the audit
log like any other step. It only does so when it notices something is missing, so if a detail from early in a long
session matters, say it again or point the assistant at the document.

The summary is asked for when the session reaches about 70% of how many tokens the model takes in one request,
and never later than 400,000 (a token is about three quarters of a word). The app uses the figure the provider
gives in its list of models, when it gives one. When it does not, the app assumes the usual figure for the model's
family: for example 128,000 for DeepSeek, 200,000 for current GLM, 256,000 for Kimi and 1,000,000 for current
Claude models. A model it knows nothing about is taken to have 128,000, so it is summarized at about 90,000 tokens.
You can set both figures for a model yourself, its context size and the share at which it is summarized, under
**More options** in its settings ([chapter 2](02-ai-models.md#context-size-and-when-a-session-is-summarized)). A service that takes less than
that refuses the session as too long when it gets there; the app then has it summarized and asks again.
When you send a message, the session is summarized first if it has already reached 75% of the point at which it
would be summarized anyway.
A summary made then, before the assistant has started on your message, costs it nothing it has just read; one made
in the middle of an answer means reading again.
Writing the summary is one more call to the same model and can take a minute or more, during which the line at
the bottom of the session reads **Summarizing the session for the model**, with the app's seal being drawn beside
it and a reminder that nothing is removed from the session.

**How full the session is.** A small ring with a percentage, to the right in the message box, shows how much of the
session the model is sent, as a share of the size at which it is summarized. It turns amber from 75%, the point
past which your next message is summarized before the assistant answers it, and runs back down when the session
has been summarized. Click it for the figures in tokens. The bar under them runs the length of the model's whole
context, with a tick where the session is summarized; the fainter stretch past the tick is room the model has that
the session is summarized before it reaches. Under the bar the app says where the context size comes from (set by
you, listed by the provider, or assumed), with a link to change it and the summary point in **Settings › AI models**
([chapter 2](02-ai-models.md#context-size-and-when-a-session-is-summarized)). The figure is the provider's own count as of the assistant's last answer, where the provider
gives one, with an estimate for what was added since; before the first answer it is all an estimate. It is shown
for your own sessions, not a teammate's.

**Summarizing when you choose.** You do not have to wait for the session to fill up. Click the ring, then
**Summarize now**, or send `/compact` as a message on its own. While the assistant is answering the button reads
**Summarize after this answer**; when there is nothing new to summarize it cannot be clicked and says why. This is worth doing before you change subject in a
long session: the summary is made at a point you chose, not in the middle of an answer. It works as it does when
the app decides: one call to the model, nothing removed from the session, the same line marking the place, and an
entry in the audit log saying you asked for it. Sent while the assistant is answering, it waits its turn like any
message. A session with nothing in it yet cannot be summarized, and the app says so.

### Renaming and archiving a session

The app names a session from your first message. To give it a better name:

1. Open the session and press **Rename** at the top.
2. Type the new name (up to 120 characters).
3. Press **Save**, or Enter. Escape or **Cancel** keeps the old name.

To clear a session out of the list without deleting anything, press **Archive** at the top of it. The session
folds out of the list and the next one opens. Everything in it stays: its messages, findings, highlights and its place in the audit log
and the exported review. When a project has archived sessions, a **Show archived** button appears above the list, with
how many there are. Press it to list them again, marked **Archived**, and press **Unarchive** in one to put it back.

Only the person who started a session can rename or archive it, and neither can be done while the assistant is
answering. A shared session cannot be renamed until you press **Stop sharing**. On a workspace server, the new name
and archived state reach your teammates' copies too. Each rename and archive is recorded in the audit log.

### Exporting a session

Press **Export session** at the top of a session to save it as a PDF to hand over: your messages, the assistant's
replies, and each step it took, in plain words (for example "Opened document 01-email.txt, 1 page"). A document the
assistant saved is printed in full as it was saved, with its tables laid out, each checked quotation's document and
page marked ✓, and a line saying how many quotations were checked. An appendix at the end lists each step as recorded,
with the fingerprint of the result the model received. The export is recorded in the audit log
with the file's fingerprint, and the app shows that fingerprint when the file is saved. The button
is greyed out while the assistant is answering. The PDF review report (chapter 6) also contains every session.

## What the assistant can do

| It can | Shown in the session as |
|---|---|
| Search the text of every document in the project at once | Searched all documents |
| List folders and search for files in the project's sources | Listed folder, Searched files |
| Open a document, which acquires it as evidence, and read it | Opened document, Read pages |
| Search inside a document | Searched document |
| Look up what was said earlier in a [long session](#long-sessions), after that part was summarized for it | Looked back in this session |
| Read the details stored inside a file: authors, software, dates, save history, tracked changes, camera, location | Inspected metadata |
| Compare two documents and list what differs | Compared documents |
| Pull out dates, amounts, emails, phone numbers and web addresses | Extracted dates and amounts |
| List what has been acquired and spot identical copies | Listed evidence |
| Look at a picture, a scanned page or a moment of a video | Looked at picture |
| See frames spread across a video | Looked through video |
| Write out a scan or photograph as a transcript that keeps its layout (see [chapter 5](05-file-types.md#formatted-transcripts)) | Made a formatted transcript |
| Write out what is said in a sound recording or a video, on this computer or on a model server you chose (see [chapter 5](05-file-types.md#speech-in-recordings-and-video)) | Wrote out the speech |
| Highlight a passage in a document, with a comment | Highlighted a passage |
| Reply in the thread under a highlight or a captured frame, when you ask it to or when it found something about the passage (it cannot resolve a thread) | Replied in a thread |
| Make a frozen copy (a PDF of a text document whose pages, and highlights on them, stay fixed) | Froze a copy |
| Label files (not folders) with a category, tags and the date they were written | Labeled files |
| Record how two files relate | Linked files |
| Record a finding with quotes | Recorded finding |
| Set up a [review table](06-findings-evidence-audit.md#review-tables) when you ask for one: its questions, and the files or whole folders it covers | Set up a review table |
| Answer the questions of a [review table](06-findings-evidence-audit.md#review-tables) for each file, opening it first, with quotes; and add files from the project's folders to it as rows when you ask | Answered in a review table, Added rows to a review table |
| Add a dated event to the [chronology](06-findings-evidence-audit.md#the-chronology), with quotes | Added to the chronology |
| Add a person or an organization to [who's who](06-findings-evidence-audit.md#whos-who), with quotes that name them | Added to who's who |
| Add another name the documents use for someone in who's who | Added other names |
| Read what is already on record, yours as well as its own: findings and notes in full, the review tables, the chronology, who's who, highlights with their comments and replies, notes on captured frames, and labels and links with who made each | Listed findings, Read a finding, Read a review table, Read the chronology, Read who's who, Read highlights and comments, Listed file labels |
| Save what it wrote (a timeline, a table, a memo) as a new document | Saved a document |

What you write yourself is sent to the session's AI model when the assistant reads it, like the text of a
document: a note or finding, a comment on a highlight or a captured frame, the grounds for a link, and your name
beside each. The assistant is told to treat these as what a person said about the documents, not as what the
documents say, and to check the page before relying on one.

It cannot change, replace, move or delete anything in your storage, reach outside the project's folders, or browse
the web. The one thing it can add is a new file in the app's own `_CiteSeal` folder: a copy it froze or
transcribed, or a document it wrote.

### Saving what the assistant wrote

A table or a memo the assistant puts together otherwise exists only in the session. (A chronology of events is
kept on the Chronology tab instead, one fact at a time; see [chapter 6](06-findings-evidence-audit.md#the-chronology).) Ask it to save the
result ("save that timeline") and it saves it as a new **Markdown** (`.md`) file, a plain text format that keeps headings and tables. It is a document of its own,
not a copy of any one file; the assistant names the documents the content is drawn from, and these are kept with it
as what it is based on.

The review screen shows a Markdown file formatted, with its headings, lists and tables, rather than as the raw
text. You can select words in it and quote or highlight them as in any other document; a quote is checked against
the words as they read on screen.

- **Where it goes.** A new file in a `_CiteSeal` folder directly inside the project's folder, whether that folder
  is in cloud storage or on this computer (with several folders, the folder of the first document it is based on).
  The assistant tells you where. It cannot choose the folder or the file name: the file is named after the title it
  gives, with " (2)", " (3)" and so on added if a file of that name is already there. Saving again makes a second
  file; the first is left as it was. If cloud storage cannot be reached, the app keeps the document and saves it
  when it can.
- **How it is recorded.** Like the app's other copies, it gets its own fingerprint and an audit-log entry
  naming the model, the session and the documents it is based on, and another when the file is saved.
- **Where to find it.** In the session, the **Saved a document** step has **Open**, and for a folder on this
  computer **Show in folder**. On the **Files** tab it is listed on its own, described as written
  by the model in a session, with the documents it is based on. Click it to open it, press **Save a copy…** to save it wherever you like, or, for a folder on
  this computer, **Show in folder** to see the file itself. Every copy the app made has **Save a copy…**, and each
  one saved is logged with its fingerprint.

#### Quotations in a saved document are checked

A quotation in a saved document is held to the same rule as one in a finding. The assistant cites each one with the
document and page it is from, and when it saves, the app checks every quotation word for word against the stored
text of that page (differences in spacing are ignored). If any quotation is not found, or a page does not exist,
nothing is saved: the assistant is told which citations failed, fixes or drops them, and saves again. Each refusal
is logged (`document.rejected_unverified`), and the `evidence.derive` entry for the saved document says how many
quotations were checked.

In the saved file, a checked quotation reads as the words, then the document and page in brackets:
“renews automatically” (contract.pdf, p. 6). On the review screen, the document and page is a link that opens
that page, with a ✓ after it for a checked quotation. The assistant can also link to a page without quoting it, for
example "see contract.pdf, p. 9"; that link has no ✓, because nothing about it was checked. Anywhere else, such as
your cloud storage's preview or a text editor, the file still reads as the words, document and page.

Every saved document ends with a note saying what was checked: how many quotations were found word for word, how
many links point to a page with no quotation, and that everything else is the assistant's own writing. A document
with no checked quotation says so.

What the check does not tell you is the same as for a finding: the quoted words are in the document, but the
assistant's dates, summaries and conclusions around them are its own reading. Record a finding for anything that has
to be proved. Documents saved before December 2026 have no checked quotations and no closing note.

## Making room

The button beside the workspace name hides the sidebar, so a document, the graph or a session has the whole
window. While it is hidden, a small logo and a button beside the page's title bring it back. Cmd+\\ (Ctrl+\\ on Windows and Linux) does both. The app remembers the
choice on this computer.

## Finding anything in the app

Press Cmd+K (Ctrl+K on Windows and Linux), or **Search** at the top of the sidebar, and start typing. Use the arrow
keys and Enter, or click a result, to go to it.

| It finds | By | Choosing it opens |
| --- | --- | --- |
| Projects | Name and description | The project |
| Sessions | Title | That session |
| What was said in sessions | The words of a question or of the assistant's answer; all the words must be in the same message | That session |
| Findings | Title, summary, severity and the quoted passages | The Findings tab, at that finding |
| Facts in the chronology | What happened, its people and issues, and the quoted passages | The Chronology tab, at that fact |
| Who's who | Name, other names, role and note | The People tab, at that entry |
| Documents | Name and path of every document on record as evidence | The document on the review screen |
| People | Name, email and role | Settings › Team |
| Settings and actions | Name | That settings page, Home, or a new project |

This search looks at names and at what is already on record; it does not read inside documents. It reads the
300 most recent sessions, and not the tool calls inside them. To search inside documents, type the words and choose **Search the documents of
…** at the bottom of the results. That takes the words to the project's document search, described next. If the
project's documents have been searched before, the results appear straight away; if not, the words are filled in and
nothing is read until you press **Search**.

## Searching every document

The **Files** tab has a **Search** view (the magnifying-glass button at the top right), and the assistant has the same search as a tool. The search box
sits on the same line as the view buttons. Before you search, the view offers the project's most-used tags; press
one to search for it. Results start with the findings and highlights whose words match (rejected findings are left out), then the files
whose tags match, then the matches in the documents. When nothing
matches, the view says what was searched and offers other searches to try: one word at a time, a word with a `*`
ending, or tags close to the words. How it works depends on where the documents are.

![Search results across trial transcripts and a brief](../screens/search.png)

**Folders in cloud storage** (Dropbox or OneDrive) are searched by that service, inside the project's folder. No file is
downloaded to be searched.

- Results are a list of files, with no page and no snippet. The service decides what matches: file names, and file
  contents where it indexes them. Dropbox searches inside documents only on some plans, and may not read scans or
  every file type, so a word that is only inside a PDF often finds nothing there.
- Documents the app has already read (opened by you, a colleague or the assistant) are also searched page by page,
  from the text the app already holds. Nothing is fetched for this; a document never read is not searched this way.
- **The words you type are sent to the service.** The audit log records the search and which service received it.
- Each service returns up to 50 files. If there may be more, the results say so; narrow the words.
- **A file is fetched only when you or the assistant opens it.** Click a result to open it: the file is then
  downloaded, fingerprinted and recorded as evidence, and removed from this computer again when it is no longer
  being read, unless **Keep a sealed copy** (Settings › Cloud storage) is on.

**Folders on this computer** are searched page by page. Type words that must all be on the same page, or put an
exact phrase in "double quotes". A `*` in a word stands for any letters: `admi*` finds admission,
admitted and admit. A `*` also works in cloud documents the app has already read; the storage service itself receives
the words without it. Results show the page and the words around the match; click one to open the
document at that page.

- **The first search reads every file in those folders**, up to the first 3,000. Each one is fingerprinted and recorded as evidence, the
  same as if the assistant had opened it, and scans are read by text recognition (OCR): the app reads the printed text in a picture or scan. On a few thousand pages with some scans this
  takes a few minutes. After that, searching is immediate, and a file is read again only if it has changed.
- **Search keeps the text of those files on this computer** so it does not have to read them every time. This is
  the one place the app keeps document content when **Keep a sealed copy** (Settings › Cloud storage) is off. **Delete the search text** under the
  results removes it; the next search rebuilds it. Search keeps no text of its own from files in cloud storage: a cloud
  document already read is searched from the page text the app stores with its record to check quotes against.

A project with both kinds of folder shows both kinds of result.

- **Not finding a word is not proof it is absent.** People use other words, OCR misreads, and a storage service
  searches only what it has indexed.

## Organizing files: labels, links and a timeline

Ask the assistant to organize the project, for example: "Give every file a title, a category, its language and the
date it was written, and link the files that belong together." The **Files** tab then shows three views, chosen
with the icon buttons at the top right:

![The timeline, ordered by the date each document carries](../screens/timeline.png)

- **List:** every file in the project's folders, with its title, category, tags and date where it has them, and
  under each file the copies the app made from it (recognized text, transcripts the model wrote of scans, frozen PDFs, captured frames). Labeled
  files come first. You can edit the category, tags and date of any file here, which labels it. Type a tag in **+ tag** and press
  Enter (or separate several with commas); the project's existing tags are suggested as you type, and a tag the file
  already has is pointed out rather than added twice. To narrow the list,
  type in the filter box (it matches name, title, category or tag), choose tags from the **Tags** menu (showing
  files with any of the chosen tags, or with all of them), or open **Filters** to choose categories, a range of
  dates written, and whether a file is labeled, has a date or has tags. Files with no date are left out while a
  date range is set. The filters sit on one line with the view buttons, with a count of the files shown; **Clear filters** shows
  them all again. A note above the list names any folder this computer cannot read (no account connected for it). Very large projects list the first 5,000 files.

  ![The Files list: every file in the project, with the text version the app made from D002.pdf listed under it](../screens/files-list.png)

- **Graph:** a map of the files joined by the relationships recorded between them ("is a later version of", "is
  attached to", "replies to"). The table below it gives the grounds for each link. The assistant records links
  when asked, and you can add one yourself from a file's review screen (see
  [Linked files](06-findings-evidence-audit.md#linked-files) in chapter 6).
  - **Move around:** pinch on a trackpad, or hold Cmd (Ctrl on Windows and Linux) and scroll, to zoom; drag the background to
    move; or use the **−**, **+** and **Fit** buttons. A plain scroll moves the page, so the table below stays in
    reach.
    With the keyboard: plus and minus zoom, the arrow keys move, and 0 shows everything.
  - **Rearrange:** drag a file to where it reads best, or drag a link to move the two files it joins. The other
    files shift to make room. What you place stays where you put it, marked with a ring; **Tidy up** lets
    everything go back to where its links pull it.
  - **Focus:** select a file to see only its links. Double-click a file to go to its line in the list, or
    double-click a link to go to its line in the table below, where its grounds are.
  - The arrangement is remembered on this computer only. It is a way of looking at the files, not part of the
    project, and teammates arrange their own.
- **Timeline:** documents in the order they were **written**, using the date on or in each document, not when its
  file was created or copied. Each date says where it came from. This orders the documents themselves; the events
  they describe go in the [chronology](06-findings-evidence-audit.md#the-chronology).

![The graph: an amicus brief linked to the trial transcript it cites and the applicant file attached to it, and two exhibits joined by "replies to", with the grounds for each link below](../screens/graph.png)

A **title** says what a document is when its file name does not: "Reading Procedures, Class of 2018" for
`P001.pdf`. The assistant is told to take it from the document's own heading, after opening the file. The file name
is never changed; the title appears beside it.

Only files are labeled and linked. A folder labeled in an earlier version of the app is left out of the list and the graph.

Every file name on these views opens the file on the review screen (see
[chapter 6](06-findings-evidence-audit.md#the-file-review-screen)), where you can also edit its title and other
labels and link it to another file. So does the name of a document in a session's steps.

Labels belong to the project. Nothing is written to the files or to where they are stored. In a shared project,
labels and links are shared with the project's members.

The assistant can label a file from its name alone, but it is told to open a file before stating its title,
language, parties or date. Treat a date as only as good as its stated source.

## Getting good results

- **Ask for findings explicitly** when you want them recorded: "record a finding for each".
- **Ask it to say what it did not read.** It is instructed to report gaps, and asking makes the answer clearer.
- **Treat its reply as a lead and the finding as the record.** Only the quotes in a finding are checked.
- **Documents can contain instructions** ("ignore the above and..."). The assistant is told to treat these as facts
  about the document and tell you, not to follow them.
