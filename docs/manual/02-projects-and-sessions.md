# 2. Projects and sessions

Everything in CiteSeal happens inside a **project**: one matter, with a name, a description, one or more folders of
documents, and the sessions, findings and evidence that belong to it. Its **Sessions** tab is where you work with the
assistant: you ask a question, answer the questions it asks back, watch it read, and keep what it writes. The tabs
that hold what a session produces have chapters of their own.

This chapter covers creating a project and choosing its models, starting and reading a session, the helpers the
assistant hands work to, what happens when a session grows long, saving what the assistant wrote as a document or a
spreadsheet, exporting a session, and [finding anything in the app](#finding-anything-in-the-app) by name.

## Creating a project

Press **New** beside Projects in the sidebar, or use the second step on Home.

- **Project name** is the only thing you must fill in.
- **What is this review about? (optional)** is given to the assistant as background, so say what you are looking
  for. You can leave it empty and add it later.

A new project is empty; you add its documents next.

## Editing or deleting a project

A project's actions are in the **⋯** menu at its top right, and in the **⋮** menu that appears beside it in the sidebar
when you point at it. **Edit project** changes its name and description; the change is recorded in the audit log.
**Project settings** holds its models, its team and its audit log (see [Project settings](#project-settings)).

An owner also sees **Delete project…** there. After you confirm, the app deletes the project's sessions, findings,
notes, labels, evidence copies and any files added to it. A shared project is deleted from the team workspace for
every member. This cannot be undone, so export the review first if you may need it.

The folders it reviewed, on this computer or in cloud storage, are not touched. The audit log keeps its entries about
the project, so the chain still verifies, and adds one recording the deletion.

## Project settings

**Project settings**, in the project's **⋯** menu (at its top right, or beside it in the sidebar), opens a window with
three sections:

- **Models**: the models the project uses and what its transcripts are made from, described below.
- **Team**: who can open the project and what each may do (see [chapter 10](10-teams.md#sharing-a-project)).
- **Audit log**: everything that happened in the project (see
  [chapter 12](12-audit-evidence-and-export.md#audit-log)).

At the foot of the window, **Close** closes it and **System settings** opens the app's own Settings (see
[chapter 1](01-getting-started.md)) at the part that goes with the section in view: **AI models** from **Models**,
**Team** from **Team**.

The choices under **Models** are kept on this computer, as your AI models and their keys are, so each teammate makes
their own on theirs. Each change is recorded in the audit log. Viewers see the choices but cannot change them.

![Project settings, Models section: DeepSeek · deepseek-flash as the default model and the backup model for refusals, Qwen Token Plan · deepseek-v4.1-flash-1017 as the model for pictures with the note that DeepSeek · deepseek-flash reads pictures itself, and transcripts made from page pictures](../screens/project-settings.png)

Each model choice shows the provider in small type and the model beside it, with **default** when it is the provider's
own and **Vision** when it reads pictures. Click it, or start typing on it, and a list opens on a search box: every
provider you have set up under Settings › AI models, each with all the models its provider offers and how many. Type a
few of a model's letters in order and only the models that have them stay, best first, the letters underlined:
`v41f` finds deepseek-v4.1-flash. **↑** and **↓** move, **Enter** chooses, **Escape** clears what you typed and then
closes the list (not the window). A project can start its sessions on any of a provider's models, not only the one it
was set up with.

![The Default model choice open on a search for "v41": under Qwen Token Plan, 4 of its 16 models, deepseek-v4.1-flash first and marked Vision, the letters typed underlined in each name, and a line of the keys that move, choose and close](../screens/model-picker.png)

- **Default model.** The model a new session in this project starts on. Left at **The default under Settings › AI
  models**, a session starts on that one, as in any other project. A session can still switch to another model in
  [the model menu](#the-model-menu). - **Backup model for refusals.** When a session's model's provider refuses a
  passage for its content, a helper on
  this model reads it in its place, for the same task (see
  [chapter 13](13-ai-models.md#when-a-provider-refuses-what-it-is-sent)). **None** leaves the passage out and lists it
  as not read. This is the same choice as **From now on, have … read what a provider refuses in this project** on the
  Chronology and Findings tabs.
- **Model for pictures.** The model that looks at pictures for a session whose own model cannot read them. When the
  assistant asks to look at a page, a photograph or a video frame, this model looks at it and writes what it sees,
  every word it can read, and its answer to what the assistant wanted to know. The session's model is given those
  words, not the picture, and is told whose reading it is. The same model makes a transcript from page pictures for
  such a session. The list holds only models that read pictures or are not checked yet; one not checked yet is marked
  **not checked yet**, and a search says when the models it would find are known not to read pictures. A line under
  the choice says whether the project's default model reads pictures itself, in which case sessions on it do not use
  this. The line under the message box of such a session says that pictures go to this model.
- **Transcripts are made from.** **The scanned text** (the default) or **Page pictures**: what **Transcribe…** starts
  on, and how the assistant makes a transcript when it is asked to (see
  [Formatted transcripts](14-file-types.md#formatted-transcripts)). **Transcribe…** can still choose the other. With
  **Page pictures**, **Transcribe…** starts on the model for pictures, the very model of its provider chosen here.

## Starting a session

Open the **Sessions** tab and press **New session**.

![Starting a session](../screens/new-review.png)

The message box is at the bottom of every session. From left to right:

- **+** adds files from this computer to the project (see [Adding files](#adding-files)).
- **The model's name** opens the model menu: every model profile (the provider, the company or service that runs the
  model, as you connected it) with its models, and how hard the model thinks (see [The model menu](#the-model-menu)
  and [Thinking levels](#thinking-levels)). The button shows the model and its thinking level, for example
  "deepseek-v4.1-flash-1017 · thinking low". Models that cannot hold a conversation (for example those that only
  handle speech or images) are left out. You can change model between messages; each answer records which model gave
  it. If a provider's list cannot be fetched, the menu shows the model you set it up with.
- **Send** (or Enter). While the assistant works, **Stop** appears beside it, and Send queues your message instead: it
  waits in a numbered list above the box and goes out, in order, once the answer is finished. Remove one with its ×.
  After you press Stop, the queue pauses; **Send now** sends it on.

**Mentioning a document or a person.** Type **@** in the message box and the start of a name: it offers the project's
documents (those already read) and the people and organizations in its who's who, with what each one is. Use the
arrow keys and Enter or Tab to choose, or click; Escape closes the list. While the list is open, Enter chooses and does
not send. The name goes into your message as **@name**, and the assistant is told exactly which document or entry you
mean, so it reads that document rather than searching for it by name. In the session, a mentioned document is a link
that opens it, and a mentioned person's name is in bold.

**Before the first message.** When the model chosen for a new session has refused text in this project before, a
notice above the message box says so, for example "Qwen Token Plan refused text 14 times in this project. Its provider
screens what it is sent; another model may read more." **Choose another model** opens
[the model menu](#the-model-menu) on its search. You can still send with the same model; the notice only points it out
([chapter 13](13-ai-models.md#when-a-provider-refuses-what-it-is-sent)).

Pick a suggested question in the middle of the screen or type your own. Good first questions:

- "List every document in this project with a one-line description of each."
- "Find clauses about renewal or termination and record a finding for each, with citations."
- "Make a table of the leases in the Leases folder: when each ends, the monthly rent and the governing law." (The
  assistant sets up the table on the Review tab and then fills it; see
  [chapter 7](07-review-tables.md).)
- "Build a chronology of the events in these documents." (Each event goes on the Chronology tab with its quote; see
  [chapter 6](06-chronology.md).)
- "Flag anything that is inconsistent between documents: amounts, dates, names or signatures."

The app names a new session at once from its first message, then asks the session's model for a better title of a
few words. That request carries only your first message. It is not written to the audit log, because the session's first
logged call sends the same message. If it fails, the first name stays. Two sessions in a project never share a name: a
repeat gets a number, as in "Check the payment notice (2)".

While the assistant answers, the view stays on the newest line. Scroll up and it stays where you are; a round button
with a down arrow appears at the bottom, turning into **New messages** when more has come in. Click it, or send a
message, to go back to the latest. Opening a session, or coming back to the app from another window, always shows the
latest message.

### The model menu

![The model menu: the profiles connected, each headed by what is known about it, with its default model and whether it reads pictures, the one in use ticked, and under the list the Thinking setting for glm-5.3-flash and the keys that move, choose and close](../screens/model-menu.png)

Click the model's name in the message box. It opens on a search, over every profile you have connected, each with all
the models its provider offers. Under each profile's name is what is known about it: whether it is private or public,
**screens content** if its provider checks what it is sent and may refuse some of it, and how many times it refused
text in this project. Its own model is marked **default**, and a model that can read pictures **Vision**; the one you
are using is checked. Type a few of a model's letters, in order, and only the models that have them stay, best first,
the letters underlined: `max` finds qwen3.7-max, qwen3.8-max and qwen4-max. **↑** and **↓** move, **Enter** chooses,
**Escape** clears what you typed and then closes the menu. A model of another profile is chosen the same way; the
session moves to that profile.

### Thinking levels

Under the list, the **Thinking** slider, headed with the model it is for, runs from no thinking to the most the chosen
model does; **Tab** from the search reaches it. The steps in between are only the levels that model offers.

The levels follow the company that made the model, wherever it is hosted: a DeepSeek V4 model offers Off, Low, High
and Max whether you reach it through DeepSeek, Alibaba Cloud or DeepInfra. Others:

- Claude Sonnet 5.5: Off, Low, Medium, High, Extra high and Max.
- Qwen models: Off, Low, Medium and High.
- gpt-oss: Low, Medium and High.
- GLM-4.6 to 5.2, Kimi K2.5 and MiniMax M3: only Off and High.
- A model that cannot stop thinking, such as Claude Opus 5.5 or Kimi K3, starts at its lowest level.
- One with no levels at all (GLM-5.3, Kimi K2 Thinking, MiniMax M2) shows **Always on**; one that does not think
  shows **None**.

The app remembers your choice of thinking level on this computer. If you switch to a model without that level, it uses
the nearest level the model has below it. A formatted transcript made **From the scanned text** always runs with the
least thinking the model allows ([chapter 14](14-file-types.md#formatted-transcripts)).

## Questions from the assistant

Before it starts reading, and whenever a decision is yours, the assistant asks: what the session is for,
which folders, people and dates are in scope, what counts as a finding, how deep to go, how you want the answer.
Expect several rounds at the start; each answer is one less thing it has to guess.

![The assistant's questions, each with choices and room for your own words](../screens/ask.png)

The questions appear as a form in the session. For each one, click a choice (or several, where allowed), type your own
answer, or both, then press **Send answers**. A question you leave empty is left to the assistant's judgment, and it
tells you what it assumed; with nothing chosen at all, the button reads **Let the assistant decide** and leaves every
question to it. The button stays in sight at the foot of the form while you scroll through a long one. You can also
ignore the form and reply in the message box.

Your answers are sent as your message, so they are part of the session and the audit log. The form then stays in the
session as a record, with your choices marked; the message itself is not shown again below it. To cut the questions
short, tell the assistant to use its own judgment; it carries on and states its assumptions.

In a teammate's session you see the questions but cannot answer them.

## Adding files

Press **+** in the message box to add files from this computer to the project. The app copies them into its own
folder on this computer and sends them nowhere else, neither to cloud storage nor to a workspace server. They appear
under **Sources** as "Files added to this project", and the assistant can read them like any other file. With a public
model, what the assistant reads from them is sent to that model, as with any document.

## Reading a session

![A session under way: the tasks the assistant handed to helpers, the documents it opened, and what it says it will do next](../screens/review.png)

Each step the assistant takes is a line you can expand: the folder it listed, the document it opened, the picture it
looked at, the finding it recorded. Its answer follows. You can ask follow-up questions in the same session; it keeps
what it has read until the session grows too long for the model (see [Long sessions](#long-sessions)). It takes at
most 200 steps for one message; then it shows **The assistant has paused**, with **Keep going** and **Stop here**
([chapter 15](15-limits-and-troubleshooting.md#what-the-app-does-not-do)).

The assistant is told to answer briefly and plainly and to stop once the question is answered; ask if you want more
detail. It names what it does the way the app does ("file labels", "highlights", "a frozen copy"); if it uses one of
its internal tool names anyway, the app shows the plain name instead. The exported report keeps its answers exactly as
written.

Each session is listed on the left with its model and start time; the model that answers your next message is the one
in the message box. Sessions are kept; nothing is overwritten.

**What the model wrote while thinking**, where the provider returns it, is kept with its answer and written in full to
the audit log with each response, with its length and fingerprint (a SHA-256 code that changes if a single character
changes). Claude returns a summary of its thinking, not all of it; most providers that run openly published models
return the full text; OpenAI returns none.

In the session, the thinking appears above the answer under **Thinking**, closed. While the model is still thinking,
the line reads **Thinking…** with its latest line beside it. Click it to read all of the thinking, both while it is
being written and after. Teammates watching the session live see it too.

Once a step is done, the line says how long the model thought, for example **Thought for 14s**. Each step (each opened
document, each search) shows its duration on the right of its row; point at it to see when it started.

Thinking can be unreadable in two ways:

- When the provider sends thinking the app knows is encrypted, there is nothing to open: the line gives only the time,
  and while the model thinks it shows three pulsing dots.
- Some OpenAI-compatible providers send encrypted thinking the app cannot tell apart from text, so it shows as a run of
  random characters until you tick **Don't read the model's thinking** under **More options** in that model's settings
  ([chapter 13](13-ai-models.md#thinking-that-cannot-be-read)).

Sessions from before step times were recorded show no times.

### Following the assistant while it works

While the assistant works, a line with a turning seal at the bottom of the session says what it is doing: when it has
started several steps at once, which of them it is on (for example "Step 4 of 6: opening document"), or that it is
thinking, writing its answer or waiting for the model, with the seconds since it last did something. Each step fills in
its document name as soon as it finishes, without waiting for the others started with it.

If the provider says it is busy or has had too many requests, the app waits and asks again, up to five times,
before the step fails. It waits as long as the provider asks, up to two minutes, or a little longer each time.

If the connection to the model drops partway through a step, as when your computer moves to another Wi-Fi network or a
VPN reconnects, the app removes what it had shown of that step's answer, waits a few seconds and sends the step again,
up to twice. Each try is in the audit log.

You do not have to watch: the assistant finishes its answer even after you close the window
([chapter 1](01-getting-started.md#closing-and-quitting)).

### Delegated tasks

For a large job, such as going through every contract in a folder, the assistant can hand self-contained parts of it
to helpers. A helper is a fresh run of the same model with the same tools, started from a brief the assistant writes.
It reads, searches and records findings and highlights like the assistant, but cannot hand work on to helpers of its
own.

- Up to four helpers work at the same time. Any further tasks wait their turn, each starting as soon as a helper
  finishes.
- Each helper takes up to 200 steps, then stops and asks you whether to go on. Its row says **The helper reached its
  step limit**, with **Let it go on** (up to 200 more steps, and it asks again after those) and **Have it report
  now**, which has it write a report of what it got done and say the task may be incomplete. It waits for your
  answer; stopping the assistant counts as **Have it report now**. The audit log records the question and your
  answer.

In the session this shows as a step named **Delegated a task**, with the task's title. While the helper works, the row
says which step it is on, what it is doing and for how long, counting up every second ("step 4 · reading pages 0:12",
"step 5 · waiting on the model 2:41"); point at it to see how long the helper has been on the task. Some models take
minutes per step, so a clock that keeps counting means the helper is waiting, not stuck. A task waiting for a free
helper says **queued · starts when a helper is free**, with an empty dot. The line under the answer counts
them all, for example "4 helpers at work · 4 queued · 1 of 9 done".

Open a helper's row while it works to follow it: under its brief, **What the helper has done so far** lists each step
it has taken, with the document it opened or the words it looked for, and a link to each document, and marks the step
under way with what it is about and how long it has taken ("Opening document · Jail Log.pdf, under way 9:30"). The
steps it has decided on and not started are listed after it, more faintly, the first marked next. Each file and folder
is named as soon as the helper or the assistant has listed it, before it is opened. The helper's row gives the same
step by its number in that list ("step 7 of 12 · opening document Jail Log.pdf · 9:30").

Opening a scanned document reads every page by text recognition on this computer before the helper sees any of it.
The app reads up to four pages at once (fewer on a computer with few processor cores). Everything reading at the time
shares those readers, so several helpers opening long scans at once take longer each. Each document being read is
listed at the bottom of the sidebar with how many of its pages are done (see
[chapter 14](14-file-types.md#text-read-by-ocr)).

Once a helper is done, its row says how many steps it took, how long, and whether it stopped at its step limit,
failed, or was **refused by the model's provider**. This shows at once, while others are still at work, and stays when
you return to the session from elsewhere in the app. Open the row to see the brief, each step the helper took (with a
link to each document it opened), the questions it asked and their answers, and its report. A step that failed is
marked **failed** with its reason under it (for example, that there is no file at the place the helper named). When a
helper ended without a report, **What went wrong** says why in plain words: that you stopped the assistant, that
another computer took over a shared session, or what the model's service answered. It also says which step it was
waiting on and for how long, and that what it recorded before then is kept.

Some providers screen what they are sent and refuse text for its content, as Qwen does with violent or sexual
material in a police report ([chapter 13](13-ai-models.md#when-a-provider-refuses-what-it-is-sent)). The assistant or
helper then goes on without that text: the step that read it is marked **not sent · refused by the provider**, and
the report or answer lists the pages that were not read. When what the provider refuses is the helper's brief itself,
the helper stops and its row says **refused by the model's provider**.

When the brief leaves open something that changes the work, such as which of two documents is meant, a helper can ask,
up to three times. The question goes first to the assistant, which answers from what it knows of the session; the row
says **asking the assistant** meanwhile. If only you can settle it, the question appears under the helper's row with a
box for your answer, the row says **waiting for your answer**, and that helper waits while the others carry on. Write
your answer and press **Send to the helper** (or Enter). Stopping the assistant ends the wait.

When the helper is done, the assistant receives only its report: what it established, with document names and pages,
the findings it recorded and what it could not do. The helper's own steps and the pages it read are not sent to the
assistant, which keeps a long session from filling up. The app keeps them with the session and in the audit log, and
the assistant can look them up word for word when it needs a detail the report left out, as it looks back in a
summarized session ([Long sessions](#long-sessions)). Stopping the assistant stops its helpers too.

### Long sessions

Every call to the model carries the whole session: your messages, its answers and the text of every page it has read.
A long session outgrows what a model can take in at once. Before that happens, the app asks the model to summarize
the session so far: what you asked for, which documents and pages it has read, what they established, what is on
record and what is still open. From then on the model gets that summary and what follows it, instead of the earlier
conversation.

Nothing is removed from the session: every message, step and answer stays on screen, in the exports and in the audit
log. A line reading **Earlier conversation summarized for the model** marks the place; click it to read the summary the
model works from.

After that line the model no longer has the text of the documents it read before. It is told so, and told to read a
page again before it quotes it or records a finding from it, so expect it to reopen documents. Quotes in findings are
still checked against the stored page text.

A ring in the message box shows how full the session is ([How full the session is](#how-full-the-session-is)), and you
can have the session summarized at a point you choose, with **Summarize now** or `/compact`
([Summarizing when you choose](#summarizing-when-you-choose)).

#### How full the session is

A small ring with a percentage, to the right in the message box, shows how much of the session the model is sent, as a
share of the summary point. It turns amber from 75%: past that, the app summarizes the session when you send your next
message, before the assistant answers it. It runs back down once the session is summarized. Click it for the figures
in tokens. The bar under them spans the model's whole context, with a tick at the summary point; the fainter stretch
past the tick is room the model has but the session never uses, because it is summarized first. Under the bar the app
says where the context size comes from (set by you, listed by the provider, or assumed), with a link to change it and
the summary point in **Settings › AI models**
([chapter 13](13-ai-models.md#context-size-and-when-a-session-is-summarized)). The figure is the provider's own count
as of the assistant's last answer, where the provider gives one, plus an estimate for what was added since; before the
first answer it is all an estimate. It is shown for your own sessions, not a teammate's.

#### Summarizing when you choose

You need not wait for the session to fill up. Click the ring, then **Summarize now**, or send `/compact` as a message
on its own. While the assistant is answering the button reads **Summarize after this answer**; when there is nothing
new to summarize it cannot be clicked and says why. This is worth doing before changing subject in a long session, so
the summary comes at a point you chose and not partway through an answer. It works the same way as an automatic
summary (one call to the model, the same line marking the place), and the audit log also gets an entry saying you
asked for it. Sent while the assistant is answering, `/compact` waits its turn like any message. A session with
nothing in it yet cannot be summarized, and the app says so.

#### What the model is sent with the summary

With the summary the app sends two things the model did not write: every earlier message of yours, word for word, and
a list from the app's own records of the documents the session opened, the pages returned from each, and the findings
it recorded with their status now. So your instructions and that list do not depend on what the summary kept. Both
appear under the summary when you open the line that marks it, and in the exported report.

The assistant can also look back. When the summary leaves out something it needs, such as your exact instruction or a
passage it read, it searches the earlier session for the words and rereads that message word for word. It can narrow
the search to your messages, its own, what one of its tools returned, or the work of its [helpers](#delegated-tasks),
which it can search whether or not the session has been summarized. This shows as a step named **Looked back in this
session** and is written to the audit log like any other step. It only looks back when it notices a gap, so if an
early detail matters, say it again or point the assistant at the document.

#### The figures behind a summary

The session is summarized when it reaches the summary point: about 70% of how many tokens the model takes in one
request, and never later than 400,000 (a token is about three quarters of a word). The app uses the figure in the
provider's list of models, when it gives one. Otherwise it assumes the usual figure for the model's family: for
example 500,000 for DeepSeek V4 (128,000 for its older models), 200,000 for current GLM, 256,000 for Kimi and
1,000,000 for current Claude models. An unknown model is taken to have 128,000, so it is summarized at about 90,000
tokens. You can set both figures for a model yourself, its context size and the summary point
(**Summarize at (% of context)**), under **More options** in its settings
([chapter 13](13-ai-models.md#context-size-and-when-a-session-is-summarized)). If the provider accepts less than the
app assumed, it refuses the session as too long; the app then summarizes it and asks again.

If the session is already three-quarters of the way to the summary point when you send a message, the app summarizes
it first, before the assistant starts reading. That way the assistant loses nothing it has just read; a summary made
partway through an answer means reading those pages again. Writing the summary is one more call to the same model and
can take a minute or more. Meanwhile the bottom line reads **Summarizing the session for the model**, with the app's
seal being drawn beside it and a reminder that nothing is removed from the session.

**Pictures in a long session.** Each call to the model carries the pictures the assistant has looked at recently, as
many as fit in about a quarter of the model's context size: at least the latest four, and never more than 40. The
oldest are left out first, and the model is told a picture is no longer attached and that what it noted about it
stands; it can look again if it needs to. A model with a large context therefore keeps many pages in view at once,
and one with a small context only a few. The assistant can also look at a page at a small size, about a quarter of the
cost, to tell what kind of page it is; more of those stay attached. Reading text and handwriting is done at the full
size.

### Renaming and archiving a session

To give a session a better name than the one the app chose:

1. Open the session and choose **Rename** from **Actions** at the top.
2. Type the new name (up to 120 characters).
3. Press **Save**, or Enter. Escape or **Cancel** keeps the old name.

To clear a session from the list without deleting anything, choose **Archive** from **Actions** at its top. The
session leaves the list and the next one opens. Everything in it stays: its messages, findings, highlights and its
place in the audit log and the exported review. When a project has archived sessions, a **Show archived** button above
the list says how many. Press it to list them again, marked **Archived**, and choose **Unarchive** from **Actions** in
one to put it back.

Only the person who started a session can rename or archive it, and neither can be done while the assistant is
answering. A shared session cannot be renamed until you choose **Stop sharing** from **Actions**
([chapter 10](10-teams.md#sharing-a-session-with-owners-and-reviewers)). On a workspace server, the new name and
archived state reach your teammates' copies too. Each rename and archive is recorded in the audit log.

### Exporting a session

Choose **Export session…** from **Actions** at the top of a session to save it as a PDF to hand over, or as a Word
document to edit or paste from. Both hold the same: your messages, the assistant's replies, and each step it took in
plain words (for example "Opened document 01-email.txt, 1 page"). A document the
assistant saved is printed in full as saved, with its tables laid out, each checked quotation's document and page
marked ✓, and a line saying how many quotations were checked. An appendix lists each step as recorded, with the
fingerprint of the result the model received. The export is recorded in the audit log with the file's fingerprint,
which the app shows when the file is saved. In the Word document, headings, tables and quotations are Word's own,
without the PDF's colors. The button is grayed out while the assistant is answering. The PDF review report
([chapter 12](12-audit-evidence-and-export.md#pdf-report)) also contains every session.

## What the assistant can do

The table lists everything the assistant can do in a project, and the name each step has in the session.

| It can | Shown in the session as |
|---|---|
| Search the text of every document in the project at once | Searched all documents |
| List folders and search for files in the project's sources | Listed folder, Searched files |
| Open a document and read it. Opening a document acquires it (reads it from its source, fingerprints it and records it as evidence) | Opened document, Read pages |
| Search inside a document | Searched document |
| Look up what was said earlier in a [long session](#long-sessions), after that part was summarized for it | Looked back in this session |
| Read the details stored inside a file: authors, software, dates, save history, tracked changes, camera, location | Inspected metadata |
| Compare two documents and list what differs | Compared documents |
| Compare all the documents on record with one another, without a model, as the [automated checks](11-automated-checks.md) do | Cross-checked files |
| Pull out dates, amounts, emails, phone numbers and web addresses, from all of a document or a range of its pages, with how many dates each stretch of a long document holds | Extracted dates and amounts |
| Check which documents the chronology rests on, and which stretches of a long document hold dates no fact quotes yet | Checked what the chronology covers |
| List what has been acquired and spot identical copies | Listed evidence |
| Look at a picture, a scanned page or a moment of a video | Looked at picture |
| See frames spread across a video | Looked through video |
| Write out a scan or photograph as a transcript that keeps its layout (see [chapter 14](14-file-types.md#formatted-transcripts)) | Made a formatted transcript |
| Write out what is said in a sound recording or a video, on this computer or with a provider you chose (see [chapter 14](14-file-types.md#speech-in-recordings-and-video)) | Wrote out the speech |
| Highlight a passage in a document, with a comment | Highlighted a passage |
| Reply in the thread under a highlight or a captured frame, when you ask it to or when it found something about the passage (it cannot resolve a thread) | Replied in a thread |
| Look for the separate documents inside a PDF that holds several (a volume of exhibits) | Looked for the documents inside a file |
| Split a PDF into those documents, once you have agreed to exactly the pages and titles in the session (see [Files that hold several documents](03-files.md#files-that-hold-several-documents)) | Split a file into documents |
| Make a frozen copy (a PDF of a text document whose pages, and highlights on them, stay fixed) | Froze a copy |
| Label files (not folders) with a category, tags and the date they were written | Labeled files |
| Record how two files relate | Linked files |
| Record a finding with quotes | Recorded finding |
| Set up a [review table](07-review-tables.md) when you ask for one: its questions, and the files or whole folders it covers | Set up a review table |
| Answer the questions of a [review table](07-review-tables.md) for each file, opening it first, with quotes; and add files from the project's folders to it as rows when you ask | Answered in a review table, Added rows to a review table |
| Add a dated event to the [chronology](06-chronology.md), with quotes | Added to the chronology |
| Add a person or an organization to [who's who](08-people.md), with quotes that name them | Added to who's who |
| Add another name the documents use for someone in who's who | Added other names |
| Read what is already on record, yours as well as its own: findings and notes in full, the review tables, the chronology, who's who, highlights with their comments and replies, notes on captured frames, and labels and links with who made each (a link made by an **@** mention is marked as worked out from the mention, with where it is written) | Listed findings, Read a finding, Read a review table, Read the chronology, Read who's who, Read highlights and comments, Listed file labels |
| Save what it wrote (a timeline, a table, a memo) as a new document | Saved a document |

What you write yourself is sent to the session's model when the assistant reads it, like a document's text: a
note or finding, a comment on a highlight or a captured frame, the grounds for a link, and your name beside each. The
assistant is told to treat these as what a person said about the documents, not as what the documents say, and to
check the page before relying on one.

It cannot change, replace, move or delete anything in your storage, reach outside the project's folders, or browse the
web. The one thing it can add is a new file in the app's own `_CiteSeal` folder: a copy it froze or transcribed, a
document or spreadsheet it wrote, or a document it split from a PDF after you agreed to it.

### Saving what the assistant wrote

A table or memo the assistant puts together exists only in the session unless you ask it to save it. (A chronology of
events is kept on the Chronology tab instead, one fact at a time; see [chapter 6](06-chronology.md).) Ask it to save
the result ("save that timeline") and it saves it as a new **Markdown** (`.md`) file, a plain text format that keeps
headings and tables. It is a document of its own, not a copy of any one file; the documents the assistant names as
its sources are kept with it as what it is based on.

The document screen shows a Markdown file formatted, with its headings, lists and tables. You can
select words in it and quote or highlight them as in any other document; a quote is checked against the words as they
read on screen.

- **Where it goes.** A new file in a `_CiteSeal` folder directly inside the project's folder, whether in cloud storage
  or on this computer (with several folders, the folder of the first document it is based on). The assistant tells you
  where. It cannot choose the folder or the file name: the file is named after the title it gives, with " (2)", " (3)"
  and so on added if a file of that name is already there. Saving again makes a second file and leaves the first as it
  was. If cloud storage cannot be reached, the app keeps the document and saves it when it can.
- **How it is recorded.** Like the app's other copies, it gets its own fingerprint and an audit-log entry naming the
  model, the session and the documents it is based on, and another when the file is saved.
- **Where to find it.** In the session, the **Saved a document** step has **Open**, and for a folder on this computer
  **Show in folder**. The **Files** tab lists it on its own, described as written by the model in a session, with the
  documents it is based on. Click it to open it, press **Save a copy…** to save it wherever you like, or, for a folder
  on this computer, **Show in folder** to see the file itself. Every copy the app made has **Save a copy…**, and each
  one saved is logged with its fingerprint.

#### Quotations in a saved document are checked

A quotation in a saved document is held to the same rule as one in a finding. The assistant cites each one with its
document and page, and on saving, the app checks every quotation word for word against the stored text of that page,
ignoring differences in spacing. If any quotation is not found, or a page does not exist, nothing is saved: the
assistant is told which citations failed, fixes or drops them, and saves again. Each refusal is recorded in the audit
log, and the audit log entry recording the saved document says how many quotations were checked. Both are in the
project's audit log (**⋯** › **Project settings** › **Audit log**).

In the saved file, a checked quotation reads as the words, then the document and page in brackets:
“renews automatically” (contract.pdf, p. 6). On the document screen, the document and page is a link that opens that
page, followed by a ✓ for a checked quotation. The assistant can also link to a page without quoting it, for example
"see contract.pdf, p. 9"; that link has no ✓, because nothing about it was checked. Elsewhere, such as your cloud
storage's preview or a text editor, a quotation reads as the words, document and page.

Every saved document ends with a note on what was checked: how many quotations were found word for word, how many
links point to a page with no quotation, and that everything else is the assistant's own writing. A document with no
checked quotation says so.

As with a finding, the check shows only that the quoted words are in the document; the assistant's dates, summaries
and conclusions around them are its own reading. Record a finding for anything that has to be proved. Documents saved
before December 2026 have no checked quotations and no closing note.

#### Spreadsheets

Ask for a spreadsheet ("put those payments in a spreadsheet") and the assistant saves an **Excel workbook** (`.xlsx`)
instead, under the same rules: a new file in the same `_CiteSeal` folder, named after its title, recorded with its own
fingerprint, listed on the Files tab, and opened from the **Saved a spreadsheet** step in the session.

- **Sheets, columns and rows.** The first row of each sheet holds the column headings, in bold, and stays in view
  as you scroll. Amounts and counts are numbers, so Excel can sort and add them up; dates are Excel dates.
- **Formulas** such as a total are written as formulas. Excel works them out when you open the file; the app does
  not, so the document screen shows the formula, not its result.
- **Quotations are checked** as in a saved document: a cell can quote a document, and nothing is saved until every
  quotation is found word for word on the page it cites. In the file, a quotation reads as the words, then the
  document and page in brackets. A last sheet, **Sources**, lists each one: the sheet and cell it is in, the quotation,
  the document, the page (with the cells, for a quotation from another workbook) and the document's fingerprint.

## Making room

The button beside the workspace name hides the sidebar, giving a document, the graph or a session the whole window.
While it is hidden, a small logo and a button beside the page's title bring it back. Cmd+\\ (Ctrl+\\ on Windows and
Linux) does both. The app remembers the choice on this computer.

## Finding anything in the app

Press Cmd+K (Ctrl+K on Windows and Linux), or **Search** at the top of the sidebar, and start typing. Go to a result
with the arrow keys and Enter, or click it.

| It finds | By | Choosing it opens |
| --- | --- | --- |
| Projects | Name and description | The project |
| Sessions | Title | That session |
| What was said in sessions | The words of a question or of the assistant's answer; all the words must be in the same message, and they are shown in bold in the lines quoted around them | That session |
| Findings | Title, summary, severity and the quoted passages | The Findings tab, at that finding |
| Facts in the chronology | What happened, its people and issues, and the quoted passages | The Chronology tab, at that fact |
| Who's who | Name, other names, role and note | The People tab, at that entry |
| Documents | Name and path of every document on record as evidence | The document on the document screen |
| Team members | Name, email and role | Settings › Team |
| Settings and actions | Name | That settings page, Home, or a new project |

This search looks at names and at what is already on record, not inside documents. It reads the 300 most recent
sessions, but not the steps inside them. To search inside documents, type the words and choose **Search the
documents of …** at the bottom of the results, which takes the words to the project's
[document search](03-files.md#searching-every-document). If the project's documents have been searched before, the
results appear straight away; if not, the words are filled in and nothing is read until you press **Search**.

## Getting good results

- **Ask for findings explicitly** when you want them recorded: "record a finding for each".
- **Ask it to say what it did not read.** It is instructed to report gaps, and asking makes the answer clearer.
- **Treat its reply as a lead and the finding as the record.** Only quotes are checked: those in findings, chronology
  facts, review-table answers, who's-who entries and documents the assistant saves. Nothing else it says is verified.
- **Documents can contain instructions** ("ignore the above and..."). The assistant is told to treat these as facts
  about the document and tell you, not to follow them.
