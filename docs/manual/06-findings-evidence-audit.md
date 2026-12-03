# 6. Findings, evidence and the audit log

## Findings

A finding is a statement by the assistant backed by one or more quotes. The app stores a finding only if every quote
appears word for word on the cited page of the stored document (differences in spacing are ignored). If a quote
does not match, the finding is refused and the refusal is logged. Quotations in a document the assistant saves are
checked the same way, and the document is not saved until all of them are found (see
[Saving what the assistant wrote](04-projects-and-reviews.md#saving-what-the-assistant-wrote) in chapter 4).

![Findings: a person's note, a person's finding with a quote, and one from the AI assistant](../screens/findings.png)

On the **Findings** tab each finding shows its title, severity, summary and quotes. Under each quote: the file, the
page (or section, or video frame and time), the file's SHA-256 fingerprint (a code that changes if a single character of the file changes), its version at Dropbox or OneDrive, and a **read by OCR** label where that applies.

Every finding starts as **proposed**. A person then presses **Confirm** or **Reject**; either can be undone with
**Reopen**. Who decided and when is recorded. The top of the tab says how many findings still wait for a decision;
once none do, it reads **Every finding has a decision**, with how many were confirmed and rejected.

What the check does and does not tell you:

- It tells you the quoted words are in the document as acquired.
- It does not tell you the summary is a fair reading of them, or that an OCR quote matches the picture. That is
  what confirming is for.

### Adding your own finding or note

Not everything worth recording comes from the AI assistant. On the **Findings** tab, press **Add a finding or note**
and fill in a title, what you found and a severity.

![The form for your own finding, with one quote](../screens/finding-form.png)

- **With a quote:** press **Add a quote**, choose the document, give the page (or section, or frame) and paste the
  words exactly as written. The app checks the quote word for word against the document, the same check the AI
  assistant's quotes go through, and refuses to save if it does not match. You can add several quotes. Only
  documents already opened in the project are listed; ask the assistant to open one, or open it from the Files tab,
  if it is missing.
- **Without a quote:** it is saved as a **note**, and marked as one: something a person knows or was told (a call,
  a meeting, an observation) with no document behind it. The app cannot check a note.

You can also write a finding while reading a document, from the
[file review screen](#the-file-review-screen): one that quotes the words you selected, or one about the document as
a whole.

In the "What you found" box, type **@** to mention another document, then pick it from the list. The mention
becomes a link that opens that document. Only documents already opened in the project can be mentioned. In the PDF
report a mention is printed as the file's name.

What you write carries your name and the time, starts as **confirmed** because writing it is putting your name to
it, and is recorded in the audit log. Anyone who can confirm findings can still reject or reopen it. It appears in
the PDF report and the JSON export with the findings, shown as "Written by" you. In a shared project your teammates
see it like any other finding.

## Review tables

A **review table** asks the same questions of many documents. The documents are its rows and the questions its
columns, and each cell holds one document's answer to one question, with the passage that gives it. Use one to compare
leases, contracts, invoices or statements side by side: when each ends, what it costs, which law governs it.

![A review table of four leases: dates, rents, governing law and consent to assign, with a seal on confirmed answers and an open ring on proposed ones, and one answer opened beside the table with its quotation](../screens/review-table.png)

**Setting one up.** On the **Review** tab, choose what to start from. A project with no table yet offers
sets of questions for the reviews most often begun with: **Contracts**, **Leases**, **Invoices and payments**,
**Correspondence** and **Expert reports**, each listing the questions it asks. **Your own questions** starts a blank
table. Whichever you choose opens the table's form with its name and questions filled in, for you to change, add to or
take out before the table is made; nothing about the choice is kept. To make another table later, use the **⋯**
menu beside **Fill with the assistant…** and choose **New table…**, which starts blank.

**Or ask the assistant.** In a session, ask for the table in your own words: "Make a table of the leases in the Leases
folder: when each ends, the monthly rent, and whether the tenant may assign." The assistant sets it up with a heading,
a question and a form of answer for each column, and the files or whole folders you named, then says what it made. It
checks for a table that already asks those questions first, and two tables cannot share a name. The table appears on
the Review tab with every cell empty, and is yours to change like any other. The audit log records that the
assistant made it, in the session it was asked for, and on whose behalf. The assistant does not change a table's
questions afterwards: use **Edit…** for that.

Each question has a **heading**, which the column shows ("Term"), the
question itself as you would ask a colleague ("When does the lease end?"), and the form its answer takes:

- **Words**, for a short answer in the document's terms;
- **Yes or no**;
- **Date**, written as the chronology writes one: `2019`, `2019-03` or `2019-03-04`;
- **Number**, digits alone (`125000` or `2.5`). Put the unit in the question: "What is the monthly rent, in USD?"

Then choose its documents (see [Choosing the documents](#choosing-the-documents) below) and press **Create table**.

**Filling it.** A table with no answers yet shows the next step above it. With more than three documents it offers
**Try on the first 3…**, to see how the questions work on a few documents before running them all, and **Fill all…**;
once there are answers, **Fill with the assistant…** above the table fills every open cell. Each opens a new session
with the request written in, for you to change or send.

The assistant opens each file and answers each open cell from that file alone, quoting the passage that gives the
answer. Each quote is checked word for word against the stored page, as a finding's is, and an answer whose quote is not
on the page, or not in that row's file, is refused. When a file does not answer a question, the cell says **Not
stated**. Every answer starts as **proposed**. With many documents, the assistant hands batches of rows to helpers.

To fill particular documents, tick their rows and press **Fill 2 rows…** (or however many you chose). Check those
answers, change a question with **Edit…** if it misses, then fill the rest.

**Checking it.** Each cell shows its answer and a mark: an open ring for proposed, the seal for confirmed, a struck
ring for rejected. Each column's heading says how many of its answers are confirmed, and carries the seal once all
of them are; when every answer in the table is confirmed, the line above it says so. Click a cell to open it beside the
table, with the question, the answer, the passage it quotes and who gave it. There you can **Confirm**, **Reject**, or
put it **Back to proposed**, and Escape puts the cell away. After a decision the next proposed answer opens, reading
across and then down. **Confirm all proposed** confirms every proposed answer the table shows; with a filter on, it
says how many and confirms only those. It asks first: each answer is recorded as confirmed by you, and the audit log
names each one and notes they were confirmed together, so use it only for answers whose passages you have read.
**Undo**, on the line above the table, puts that batch back straight afterwards.

The assistant never changes an answer that someone has confirmed. A rejected or proposed answer can be answered again,
and the new answer replaces it. The audit log keeps every answer that was given.

**Writing an answer yourself.** In the opened cell, press **Answer it yourself** (or **Write the answer**). Give the
answer in the question's form, or tick **The document does not say**. Paste the words that give the answer, with
their page; they are checked against that file, or the text OCR read from it, before the answer is kept. A file no one
has opened yet is opened then. Passages already quoted stay unless
you untick them. An answer you write carries your name and starts as confirmed.

**Changing the table.** **Edit…**, beside the table's name, renames it, adds, reorders or takes out questions, and adds or takes out
documents (see [Choosing the documents](#choosing-the-documents)). Before saving, the dialog says what the change will cost:

- Taking out a question, or a document, deletes its answers.
- Changing a question's wording or form keeps its answers, but marks them with a dashed ring as answers to the earlier
  question. They count as still to answer: they cannot be confirmed as they are, and filling the table answers them
  again.
- A document added later has empty cells. Filling the table answers only those, and leaves the confirmed answers as they
  are.

**Delete table**, in the same dialog, deletes the table and its answers for everyone on the project. The documents are
not touched.

**Finding your way.** Type in the box to show only the documents whose name or folder contains the words. Tick
**Only rows not yet confirmed** to hide the rows whose every answer is confirmed. Click a document's name
to open it. A long table is drawn as you scroll: the first 100 documents at once, more as you near the end of
them.

### Choosing the documents

The **Documents** part of the dialog lists every file in the project's folders, whether or not anyone has opened it,
the same files the Files tab lists. They are grouped by folder: the files at the top of the project's folder first,
then each folder inside it.

![The documents of a review table: every file in the project's folders, grouped by folder, with a checkbox on each folder that chooses all of its files](../screens/review-table-documents.png)

- **Tick a file** to make it a row, or **tick a folder** to choose every file in it. A folder with some of its files
  chosen shows a dash and says how many ("2 of 5").
- **Filter by name or folder** to narrow the list, then press **Choose all shown** or **Clear shown** to choose or
  drop every file the filter shows.
- **Nothing is downloaded to make a table.** A file is opened, and so fingerprinted and put on record, only when its
  answers are filled in, by the assistant or by you, or when you click its name in the table. A table of hundreds of
  files in Dropbox or OneDrive is ready at once.
- **The copies the app makes for itself are not listed.** The text OCR read from a scan, a transcript or a frozen
  PDF is read through the file it was made from, so choose the original: its answers may quote either.
- **The list follows the project's folders.** Adding a folder on the **Sources** tab lists its files straight away,
  with all the folders inside it, and taking a folder out removes them from the list, even while the dialog is open.
- **A row whose file has gone** (its folder was taken out of the project, or the file was moved or deleted) stays in
  the table with its answers. The list marks it "No longer in the project's folders"; untick it to take it out.
- A note under the list names any folder this computer cannot reach now, such as a Dropbox folder not shared with
  your account; its files are not listed until it can be reached. Very large projects list the first 5,000 files.

### Exporting a review table

Choose **Export…** from the **⋯** menu beside **Fill with the assistant…**, then:

- **Excel workbook**, with three sheets. **Answers** is the table as shown, each answer beside its status; numbers go
  in as numbers, so they can be added up. **Quotations** has one row for each passage quoted, with its page,
  fingerprint, and who answered and who confirmed. **About** lists the questions as they were asked.
- **CSV**, the table alone.

Neither includes the documents. Each export is written to the audit log with the file's fingerprint. The project's PDF
report counts each table's answers on its cover page, and its JSON export includes every table with its answers (see
[Exporting a review](#exporting-a-review)).

## The chronology

The **Chronology** tab lists what happened and when, earliest first. Each entry is a **fact**: a date, what
happened in a sentence or two, the people involved, a few short **issues** it bears on, and the passages that show
it. A fact's quotes are checked word for word against the stored page, as a finding's are, and a fact whose quote
is not on the page is not saved.

The facts sit in one panel, with a heading for each year that stays at the top while you scroll through that year.
Beside the dates runs a line, unbroken from the first year to the last fact: a seal on it marks a confirmed fact and an
open ring one still proposed, so you can see what is left to check without reading every fact. Each year is a station on
the line, with how many facts it holds and how many are proposed. Once every fact of a year is confirmed, its station
carries the seal and the heading says so ("7 facts, all confirmed"). A fact that quotes several passages shows the first; **Show 2 more passages**
(or as many as there are) shows the rest. A line under the filters says how many facts are shown and how many of
them are proposed.

![The chronology: facts in date order beside a line of time, a seal on the confirmed ones, and a dashed stretch marking seven months with nothing on record](../screens/chronology.png)

**Building one.** Ask the assistant, for example "Build a chronology of the events in these documents", or press
**Ask the assistant to build one** on the empty tab. It adds each dated event it finds as a fact, which starts as
**proposed**. It reads the chronology first, so asking again does not add the same event twice: an event already
there with the same date and the same quote is refused. When two documents give different dates or accounts of the
same event, it adds each as its document gives it and records a finding about the conflict, quoting both.

**Checking it.** Each fact has **Confirm**, **Reject** and **Reopen**, as a finding has, and who decided and when is
recorded. **Confirm all proposed** confirms every proposed fact the list shows at once (with a filter on, it
says how many, and confirms only those). It asks first: each fact is recorded as confirmed by you, and the audit log
names each one and notes they were confirmed together, so use it only for facts whose passages you have read. **Undo**,
on the line under the filters, puts that batch back to proposed straight afterwards. Click a document's name under a
quote to open it at that page. Rejected facts are hidden; the status menu under **Filters** shows only the proposed
facts (the ones still waiting for a decision), only the confirmed or only the rejected ones, or every fact.

**Dates.** A fact's date is as precise as the documents allow: a year (`2019`), a month (`2019-03`) or a day
(`2019-03-04`), with a time (`2019-03-04 14:30`) when one is written. It is shown in words, such as "March 2019".
Tick **The documents give this date only roughly** when they say "about" or "early March"; the date then reads
"About March 2019". For something that lasted a while, give **Until** as well. A year comes before the months in
it, and a month before its days.

**Nothing on record.** Where the chronology has a long stretch with nothing in it, the line of time turns to dashes
between the two facts, with how long it lasts beside it ("about 7 months") and a sentence saying so: "Nothing on record
between April 2019 and November 18, 2019." A stretch counts when it is
longer than a month and at least three times the usual space between facts in this chronology. It describes the
chronology, not what happened: nothing may have happened then, or nothing was found or added. The line is not shown
while a filter narrows the list.

**Finding your way.** Type in the search box to show the facts whose statement, people, issues or quotes contain the
words. **Filters**, beside it, opens a panel to choose a person, an issue, a range of dates (a fact counts when any
part of its date falls in it) or a status; the button counts the filters that are on. Click a person or an issue on a
fact to show only the
facts that name it; click it again to show them all. While a person or an issue is chosen, a line above the facts says
how many name it and the span of time they run over, for example "Ana Diaz is named in 3 facts, from January 14, 2019
to November 18, 2019". **Clear filters**, on that line, shows every fact again.

A long chronology is drawn as you scroll: the first 150 facts at once, more as you near the end of them. A fact you
open from search is drawn wherever it is.

### Adding and changing a fact yourself

Press **Add a fact** and fill in **When**, **What happened**, and, if you wish, **Until**, **People** and
**Issues** (separate several with commas). **Add a quote** works as it does for a finding: choose the document, give
the page (or section, or frame) and paste the words exactly. Without a quote the fact is saved and marked **note**: it
rests on what you know, with no document behind it.

You can also add a fact while reading a document: select the words that show the event and press **Add to
chronology**. The form opens in the panel beside the page with those words as its quote.

Press **Add to chronology** to save it. The new fact is brought into view where it falls in time, and marked for a
moment. A fact you write carries your name and starts as confirmed, as your own finding does.

**Edit** on a fact changes its date, statement, people and issues. Its quotes stay as they were checked; to quote
other words, add a new fact. A changed fact shows who changed it and when. If it is someone else's, it goes back to
proposed, so that someone confirms it as it now reads; one you wrote yourself stays confirmed in your name.

### Exporting the chronology

Press **Export…** on the Chronology tab and choose:

- **PDF**, to read and hand over: each fact in date order with its quotes, their documents and fingerprints, who
  recorded it and who confirmed it, the lines marking long stretches with nothing on record, and the rejected facts at
  the end.
- **CSV, for a spreadsheet**: one fact a row, every status included, to open in Excel or Numbers.

Neither includes the documents. Each export is written to the audit log with the file's fingerprint, shown when the
file is saved. The project's PDF report and JSON export also include the chronology (see
[Exporting a review](#exporting-a-review)).

## Who's who

The **People** tab lists the people and organizations in the documents. Each entry has the name the documents use
most, what the documents say they are (their **role**, such as "Chief Executive, Acme Corp"), the **other names** the
documents use for them ("Ms. Diaz", "A. Diaz", an email address), and the passages that show it, checked word for word
like a finding's quotes. People and organizations are listed apart, by name.

![Who's who: each person with their role, other names and quote, and beside them the facts of the chronology that name them](../screens/people.png)

Beside each entry are the facts in the [chronology](#the-chronology) that name them, by any of their names, in date
order: how many, the span of time they run over, the first few (**Show all** lists the rest), the documents those facts
quote and the issues they bear on. Click a fact to open it in the chronology, or **Open in the chronology** to see the
chronology filtered to that person.

**Building it.** Ask the assistant, for example "Build a who's who of these documents", or press **Ask the assistant
to build one** on the empty tab. Its entries start as **proposed**. Every name it gives, the entry's own and each other
name, must appear in one of the passages it quotes, and the app checks that as well as the quotes themselves. It adds
another name to someone only when the documents make clear it is the same person; when that is only likely, it is told
to ask you.

**Adding someone yourself.** Press **Add someone**, give the name and say whether it is a person or an organization.
The role, other names, a note and quotes are optional. A note is your own remark, shown as **Reviewer's note**, not as
what the documents say. Press **Add to who's who** to save. An entry you write carries your name and starts as
confirmed.

**One name, one entry.** Two entries in a project never share a name, whatever the capitals or spacing, because the
chronology could not tell them apart: a name that another entry already has is refused, with the name of that entry. A
rejected entry gives its names up.

**Names the chronology uses that are not listed yet** are gathered at the end of the tab, each with how many facts use
it; the line under the filters links there. For each one, **Add** starts a new entry with that name. Or choose who it
is under **Same as…**: the row then says what will happen, and **Add** gives way to **Merge** and **Cancel**. Nothing
changes until you press **Merge**, which makes the name another name of the person you chose, so that its facts become
theirs. This is how "T. Becker" and "Tom Becker" become one person. Merging counts as a change to that entry: if
someone else's entry was confirmed, the row says it will go back to proposed, for someone to confirm as it then reads.

You stay where you are, so you can work down the list. Where the row was, a line says what was merged and how many
facts joined; **See them** takes you to that person with those facts marked, and **Undo** takes the name back off,
returning it to the list. The line stays until your next merge. To take back an older merge, edit that entry and
remove the name from its other names.

Each entry's buttons, and who recorded it, are under its name. **Checking and changing an entry** work as for a fact: **Confirm**, **Reject** and **Reopen**, and **Edit** for the
name, kind, role, other names and note, while the quotes stay as checked. A change to someone else's entry puts it back
to proposed, so that someone confirms it as it now reads, unless only the note changed; one you wrote stays confirmed in
your name. Type in the search box to find someone by name, role, other names or note, or open **Filters** to show only
people or only organizations, or entries of one status.

In the chronology, a person in who's who is found by any of their names: choosing **Ana Diaz** in the person menu, or
clicking a chip that says "Ms. Diaz", shows every fact that names her either way.

## Evidence

Every document the assistant opens is recorded as evidence. Opening a document:

1. reads it from its source, without changing it;
2. computes its SHA-256 fingerprint;
3. compares it with the fingerprint Dropbox or OneDrive reports, where it gives one the app can recompute;
4. writes a chain-of-custody entry, a record of who handled the file: who, when, which file, which version, which
   fingerprint.

### No copies are kept, unless you ask

By default the app does not keep documents on this computer. A document is held only while a session step is
reading it and is deleted when the step ends. A document you open on the review screen is held while it is open
on any screen, so moving through it does not fetch it again, and deleted when you close it. The next time it is needed, the app reads it from its source again
and checks it against the fingerprint on record. If the file has changed, the app refuses to read past the change,
says so, and records it; opening the file again records the new version as a separate entry.

What does stay on this computer is what the assistant quoted or read aloud in the conversation, the fingerprints,
the logs, the copies the app made itself (text versions read by OCR, transcripts, frozen PDFs and captured frames,
which could not be made again word for word), and, once you have searched folders on this computer, the text kept for searching them (which you can
delete; see [chapter 4](04-projects-and-reviews.md#searching-every-document)).

Turn on **Keep a sealed copy of every document opened** under Settings › Cloud storage if you need the original to survive
being changed or deleted at its source. Each document opened from then on is also stored read-only here.
The stored copy is re-checked against its fingerprint every time it is read, so a damaged or altered copy is
caught. If the file later changes in the cloud, opening it again creates a new record; the earlier one is kept.

**Check every document against its fingerprint**, in the project's ⋯ menu, re-reads each document (or recomputes the fingerprint of its kept copy) and reports
any that no longer match.

### Every time a document is opened

Each time the assistant opens, reads, searches, compares or looks at a document, an entry is written to the audit
log with:

- the document and its fingerprint, and which tool read it;
- the person the session is running for;
- the model and the address of the service that runs it, marked private or public;
- the name and network addresses of the computer it happened on.

The addresses recorded are the computer's own network addresses and its public internet address. On a workspace server, the entry also records the address the
server saw the computer calling from.

The public address is found by asking a lookup service, `icanhazip.com`, which is run by Cloudflare. That service
sees that your computer asked and nothing else: no document, user or project detail is sent. It is asked at most
once every ten minutes during a session, and if it cannot be reached the address is recorded as unknown and the
session carries on. It is not asked at all when a session uses a private model and only folders on this computer.
Whoever installs the app can point it at a different service or turn the lookup off; the README explains how. In a shared workspace the server also stamps each entry with the
address the report arrived from, which the desktop cannot alter.

The audit log also records, for each document, which AI models received its content, marked private or public, and
whether a picture of it was sent (see [chapter 2](02-ai-models.md#keeping-track-of-what-was-sent)). In a shared
project it covers every member's calls, because the project's log is shared.

### Text versions of documents read by OCR

When a document is read by OCR, the app also saves the result as a plain-text file. That file is evidence in its
own right: it has its own fingerprint, is listed under the original with a "↳", and records which document and
which recognizer it was made from. It can be opened, searched and quoted like any other document, and quotes from
it keep the **read by OCR** label.

Opening a text version is always recorded against the original as well, so the original's audit trail includes
every use of its text version.

### Formatted transcripts written by a model

A transcript the assistant makes of a scan or photograph (see
[chapter 5](05-file-types.md#formatted-transcripts)) is saved as a PDF named after the original, ending
`.transcribed.pdf`, with the model's headings, lists and tables. Like a text version it is evidence in its own right,
listed under the original with a "↳" and described as **Formatted transcript written by** the model
that wrote it. Its first lines record the original's SHA-256, the model and when it was made. Each page of the
original starts a new page, headed "page N of the original", with a note when that page was not transcribed.
Transcripts made before this was added are Markdown files (plain text with simple layout marks) ending
`.transcript.md`.

It can be searched, quoted, highlighted and cited like any PDF. Its page numbers are its own: a long page of the
original can run onto a second page of the transcript. It is a model's reading of the pages, not the document:
the assistant is told to say when it quotes from a transcript, and you should check names, dates and amounts
against the original before confirming a finding.

Unlike an OCR text version, a transcript cannot be made again word for word, so it is always kept on the computer
that made it, whatever the **Keep a sealed copy** setting (Settings › Cloud storage) says. A teammate who needs one makes their own.

### Speech transcripts

What the app wrote out from a sound recording or a video's soundtrack (see
[chapter 5](05-file-types.md#speech-in-recordings-and-video)) is saved as a text file named after the original,
ending `.speech.txt`. It is evidence in its own right, listed under the original with a "↳" and described as
**Speech written out by** the recognizer and where it ran: this computer, or the model server you chose. Its first lines record the original's SHA-256, the
recognizer, when it was made, the language it was set to, how long the recording runs and how much of it was too
quiet to hold speech. Then comes one line for each stretch of speech, starting with its times.

It can be searched, quoted, highlighted and cited like any text document. A quote that includes the times at the
start of a line shows a reader where to listen. It is a recognizer's hearing of the recording, not the recording:
the assistant is told to say when it quotes from a speech transcript and to give the time, and you should listen to
that moment before confirming a finding. Making one on this computer sends
nothing anywhere; making one on a model server sends the pieces of the recording that hold sound to that server.
Reading it in a session sends it to the session's model like any other document.

A speech transcript may not come out the same on another computer, so it is always kept on the computer that made
it, whatever the **Keep a sealed copy** setting (Settings › Cloud storage) says. When the recording is in Dropbox or OneDrive, the transcript is
also saved in the app's `_CiteSeal` folder beside it, like the app's other copies, so teammates open the same
transcript. For a recording in a folder on one computer, a teammate who needs a transcript makes their own.

#### A recording with its transcript

Open a video or sound recording that has a speech transcript and the transcript is shown under the player, on the
same screen. From the transcript's own page, **Open the recording** takes you there.

A sound recording's screen is laid out like a video's, without the picture: the player, **Transcribe speech…**
under it, then the transcript. Until a transcript has been made, its place under the player says so.

- **Following along.** The line being said is marked and kept in view as the recording plays. Click a line to play
  from it. With the keyboard, Tab to the transcript, move between lines with the up and down arrows, and press Enter.
- **With a captured frame.** While a captured frame is open over the player, the transcript marks and scrolls to
  the line being said at the frame's moment. **Back to the video** returns it to where the player is.
- **Subtitles.** A video shows each line over the picture as it is said. **Hide subtitles** under the player turns
  them off, and the choice is remembered on this computer. Subtitles are the recognizer's hearing, shown at the
  transcript's times; they are not part of the video and are not in a captured frame.
- **Highlighting and quoting.** Select words in the transcript and pick a color, **Add a finding** or **Add to
  chronology**, as on any text document. The highlight, finding or fact is recorded against the transcript and
  checked against its words. In the panel it is listed with the time the words were said, for example "0:42 in the
  transcript"; click it to take the recording to that moment and listen.
- **How exact the time is.** The time is that of the transcript line the quote starts on, to the second. A quote in
  the middle of a long line goes to the start of that line. A selection can run over several lines, and then
  includes the times at the start of the later ones.

- **Coming back to it.** Elsewhere in the project, a finding, a fact or a highlight that quotes a speech transcript
  opens the recording at the moment the words were said, with the transcript beside it, when you click its
  document name. **Open the transcript** above the transcript shows it as a document of its own.

When a recording has more than one speech transcript, the newest is shown; the others open from the Files tab. A
transcript that is not on this computer is not shown beside the recording. Opening a recording this way is logged
as opening both the recording and its transcript.

## The file review screen

Click a file's name anywhere in a project to open it on the review screen: on the **Files** tab (list, graph table
and timeline), under a finding's quote, or in a session's steps. Opening it is recorded like
any other access. A file nobody has opened yet is acquired and fingerprinted first.

The page is on the left. The panel on the right has five parts: the file's details, the files it is linked to,
findings, the facts in the chronology that quote this document, and highlights.
The button at the top right hides the panel to give the page the full width, and shows it again.

### File details

Press **Edit** to give the file a title, a category, tags and the date it was written, with where that date comes
from. These are the same labels the Files tab shows and the assistant sets. A frozen copy shares the labels of the
document it was made from. Nothing is written to the file.

**Transcribe…**, beside **Edit** on a scan, PDF or picture, has an AI model write the document out in the layout of
the original, as a PDF saved beside it (see [Formatted transcripts](05-file-types.md#formatted-transcripts) in chapter 5).

### Linked files

Press **Link** to record how this file relates to another file in the project. The link reads as a sentence, "this
file *relation* the other file":

1. Under **This file…**, say how it relates in a few words: "replies to", "is attached to", "is a later version
   of". Common wordings are suggested as you type; any other wording is accepted. It needs at least 3 characters.
2. Under **The other file**, type part of the other file's name, title or folder and choose it from the list. Any
   file in the project's folders can be chosen, including one nobody has opened or labeled yet.
3. Under **Grounds (optional)**, say why, if you wish. The grounds are shown with the link.

The link is then listed here on both files, each naming the other and marked with two joined rings, with who made
it and when; the assistant's links are listed the same way. Click the other file's name to open it: the link you
came by is marked for a moment on the file it leads to. It is
also drawn on the **Graph** view of the Files tab, alongside the links the assistant records (see
[chapter 4](04-projects-and-reviews.md#organizing-files-labels-links-and-a-timeline)). **Remove link** takes it
away. Making and removing a link are both written to the audit log with your name. A frozen copy shares the links
of the document it was made from. Nothing is written to either file.

![The review screen's panel: under Linked files, a brief that refers to a trial transcript, with the grounds for the link](../screens/linked-files.png)

### Findings from a document

- **About selected words:** select words on the page and press **Add a finding**. The finding quotes those words,
  and the app checks them against the stored page when you save, as it does for any quote. A quote needs at least
  8 characters.
- **About the whole document:** press **Add** beside Findings. It quotes nothing, so it is saved as a note, tied to
  the document and listed here and on the Findings tab as "About" that file.

Both carry your name and start as confirmed, like any finding you write yourself.

### The chronology beside a document

Under **Chronology** in the panel are the facts that quote this document, each with its date, status and the words it
quotes; click one to go to its page. To add one, select the words that show the event and press **Add to
chronology** (see [The chronology](#the-chronology)).

### Reviewing a video

A video opens in a player on the review screen. The AI assistant does not need to have looked at it; this is for
your own review.

1. Play or scrub to the moment that matters and pause.
2. Press **Capture this frame**. The picture is kept with its time in the video, and listed under **Captured
   frames** in the panel with its own SHA-256.
3. Press **Comment** under the frame in the panel to write its **comment**. Type **@** to mention a person or a document.
   Colleagues reply under it, and the thread is resolved, as for a highlight (see
   [Highlighting and commenting](#highlighting-and-commenting)).
4. To point at something in the picture, open the frame (click its small picture) and click the spot. A numbered
   note appears there; write what it marks in the panel. Click a note's number on the picture to go to what is
   written about it; the note you are reading or writing is marked on the picture. To tell points apart, click a
   note's number in the panel and pick one of the seven colors; a new point is yellow. The frame's small picture
   in the panel shows where its points are. **Back to the video** returns
   to where you paused.

![A frame captured from a video, with two numbered notes on the picture and a comment in the panel](../screens/video-frames.png)

Click a frame's time to jump the video to that moment.

If the video has a speech transcript, it is shown under the player with subtitles over the picture; see
[A recording with its transcript](#a-recording-with-its-transcript).

A captured frame is a document of its own: it appears on the Files tab under the video it came from, with its
own SHA-256 and the moment it was taken, and it is always kept on this computer. Capturing, commenting and removing
are written to the audit log. Removing a frame takes it off the list; the log still says it was captured and what
was written, and the picture stays on record. In a shared project teammates see your frames, comments and notes.

The player is built into the app, so it plays MP4, MOV and WebM files in the common encodings.
A video it cannot play is still fingerprinted and recorded. You can add a finding about the video as a whole; a
frame cannot be quoted in a finding, because there are no words to check.

### Exporting a document's comments

Press **Export** at the top of the review screen to save a PDF of the document with its comments:

- **For a PDF,** the original's pages come first, with each highlight drawn where it is and numbered. Nothing else
  on the pages is changed. If the original cannot be edited (it is damaged, or locked against changes), it is left
  out and the export says so.
- **Then the comments and findings:** the document's details and fingerprint, each highlight in page order with its
  number, color, the quoted words (or a picture of a highlighted area), the comment, who made it and when, the
  replies under it and whether it was resolved, and the findings that quote the document.

Other documents export the comments and findings alone. Each export is recorded in the audit log, with whether the
original was included.

To export one session with the assistant on its own, see
[chapter 4](04-projects-and-reviews.md#exporting-a-session).

### Opening a document in its own window

Click the **open in a new window** icon (a square with an arrow) next to the file name, either at the top of the
review screen or beside each name in the **Files** list. The document opens in a separate window, at the page you were on (from the review screen), so you can keep it beside the project or move it
to another screen. Everything works as it does in the main window: highlights, comments and findings you make there
appear in the project straight away. Close it with the window's own close button, or press Esc.

### Moving between pages

A PDF with more than one page has a page navigator at the top of the screen, beside the zoom buttons. It shows the
page in view and the total, for example **12 of 231**. Use **‹** and **›** to go back or forward a page, or click
the number, type a page, and press Enter to jump straight to it.

### Highlighting and commenting

![The file review screen: a trial exhibit with a highlighted line, and the panel with the findings that quote it and the comment](../screens/viewer-highlight.png)

- **Highlight:** select words on the page and pick one of seven colors: yellow, green, blue, pink, orange, purple
  or teal.
- **Comment:** press **Comment** under the highlight to open the box; what you write is the highlight's comment.
  Making a highlight does not open the box, so you can mark several passages first. Press Enter, or the return-key button inside the box, to
  save it; Shift+Enter starts a new line, and Esc or **Cancel** (also inside the box) closes it without saving. To
  change a comment, point at it and press the pencil that appears. Type **@** to mention a person on the project or another document: a person's name is shown
  in bold, and a document's name is a link that opens it.
- **Find its comment:** click a highlight on the page and the panel scrolls to its comment and marks it, showing
  the panel again if you had put it away.
- **Change or remove:** each highlight has color dots and a **Remove highlight** button. Removing a highlight leaves a record
  in the audit log of what it said, and removes the replies under it too.
- **Reply:** once there is a comment, the button says **Reply** and adds a reply under it, as in a shared document, written and sent the
  same way. Each reply shows who wrote it and when. Only the person who wrote a reply can change or delete it, with
  the pencil and bin that appear beside their name when you point at it. A deleted reply stays in its place as "A reply by … was deleted", and what it said
  stays in the audit log.
- **Resolve:** press **Resolve** once the question in a thread is settled. The thread folds into one line, marked with a seal,
  saying who resolved it and when; press **Show** to read it, and **Reopen** to start it again. Changing a highlight's color or
  comment does not reopen its thread. Owners and reviewers can reply and resolve; viewers can read the threads.
- **Quoted in findings:** passages that findings quote are underlined on the page and listed under Findings in the side panel, with a seal on those a person has confirmed.

- **Highlight an area:** press the area button at the top of the review screen (a square inside corners), drag a
  box on the page, and pick a color. Use it for a signature, a stamp, a face in a photograph or part of a
  screenshot. It needs no words, so it works on any PDF page straight away, scanned or not, with no waiting for the
  scan to be read, and on a picture file (JPEG, PNG and the like). It is listed as "An area of the page", or on a
  picture file "An area of the picture", and takes a comment like any highlight. Press the button again, or Esc, to
  go back to selecting words. An area cannot be quoted in a finding, because there are no words to check. A frame
  captured from a video takes numbered notes instead (see [Reviewing a video](#reviewing-a-video)).
- **Place a numbered point:** press the pin button beside the area button, click the spot on the page or picture,
  and pick a color. A pin with a number marks the spot, and it is listed as "Point 3 on the page". Numbers count up
  on each document and are never reused, so "point 3" keeps meaning the same spot after another point is removed.
  Like an area, a point takes a comment and cannot be quoted in a finding. When you export a document's comments,
  each point is drawn on the original as a numbered pin, and the list shows the page around it.

### Every highlight in the project

![The Highlights tab: highlights grouped by trial transcript, each with its quote, comment, color and page](../screens/highlights.png)

The project's **Highlights** tab lists every highlight in every document, grouped by document: the quoted words
(or "An area of the page", or "Point 3 on the page"), the comment, the page, who made it and when, how many replies
it has and whether its thread is resolved. Click one to open its document at that
page; click a document's name to open it at the start. The color buttons at the top show only the highlights of
one color.

![An area highlight drawn around a trial exhibit sticker, listed in the panel as "An area of the page" with its comment](../screens/area-highlight.png)

**Scanned PDFs** can be highlighted by their words too. The words OCR read on each page are laid invisibly over the picture, so
you select them like any other text. They appear about a second after the page, read for that page only, so a long scan
does not wait for its other pages. OCR can misread a word; what you select is
the OCR's reading, so check it against the picture. A page with only a short digital stamp on it (an exhibit number,
a case number) is read by OCR as well, and keeps the stamp's text.

A highlight is tied to the page and the exact words, and is refused if those words are not on that page. That is
the same rule a finding's quote is held to, and it applies to highlights the AI assistant makes too.

### Automated checks

The project's **Automated checks** tab downloads every file in the project's folders and checks them against each
other. Press **Download and check all files** (**Check again** once there are results). For each file that is new, or
has changed since it was last read, the check:

1. **downloads it** from Dropbox or OneDrive (a file in a folder on this computer is read where it is);
2. **fingerprints it and records it as evidence**, as when the assistant opens a document, so it is on record from then
   on, with the access in the audit log;
3. **reads its text** (by OCR where it is a scan) and keeps it in the search index, so every word of it can be
   searched (see [Searching every document](04-projects-and-reviews.md#searching-every-document));
4. then **compares every document on record** with the others, as described below.

A file already read at the version its folder holds now is not downloaded again, and what the comparison worked out
from each document is kept in the app's database, so a later check only downloads and reads what is new or changed.
The downloaded copy is removed from this computer once read, unless **Keep a sealed copy** (Settings › Cloud storage)
is on. Up to 5,000 files are taken on in one check.

While it runs, the tab names the file being downloaded and how many of the total are done, then the documents being
compared. A check keeps running if you go to another tab, and the progress is there again when you come back. The
first check of a large project takes a while: every file is downloaded and read, by OCR where it is a scan. The line
at the top then says how many documents were compared and how many were downloaded in that check. Files that could not
be read (an unknown format, larger than the download limit) and folders this computer could not reach are listed under
it, with the reason; nothing is left out silently.

The latest results are kept with the project, so they are still there when you reopen the app. In a project shared
through a workspace server, the results go to your colleagues too, encrypted like the rest of the project's log: they
see the latest check, whoever ran it, with that person's name beside the date. Nothing is sent to a model: the checks
run on this computer.

**A check runs by itself when you add a folder,** but only reads folders on this computer: for a Dropbox or OneDrive
folder nothing is downloaded until you press the button. Open the Automated checks tab to watch it.

The results open with four counts, **Copies**, **Versions**, **Shared values** and **Worth a second look**; click one to
jump to its list. Long lists show their first entries and a **Show all** button. The lists are, strongest signs first:

- **Copies:** the same bytes under different names or paths, and different files holding the same words (a PDF and
  the Word file it was printed from, for example), ignoring spacing, capitals and quote styles.
- **Versions of one another:** files that share most of their wording, such as drafts and redlines, oldest first
  where the file records a date, each with how alike it is to its closest version. Ask the assistant to compare two
  of them to see what changed.
- **In more than one file:** numbers next to a label such as "Invoice No.", "PO", "Case No." or "Account", IBANs, sums of
  1,000 or more, and email addresses found in two or more files. Open one to see the words around it in each file, and
  click a file to open it at that page. Values found in almost every file, such as a letterhead's address, are listed last.
- **Worth a second look:** points about single files. These are the same observations **inspect metadata** makes
  (an editing tool as the producer, incremental saves, tracked changes, a renamed file type), plus a date written in
  the text that is later than the date the file records being created, a file modified before it was created, and
  versions of one document made with different software.

Only dates written in a way that cannot be misread (2024-06-15, June 15, 2024, 15 June 2024) are compared; 06/07/2024
is left out because it could be either day first or month first. Each result is a lead to read and confirm, not a
finding. The assistant can run the same comparison (**Cross-checked files** in a session) over the documents on record, and is
told to start there when a review covers many files; it does not download the folders itself.

### Text and Word documents

A text document (plain text, Word, source code, a transcript) is shown as its text, split into numbered sections of
about 3,000 characters, the same sections the app stores and checks quotes against. Select words to highlight them
or to write a finding that quotes them, as on a PDF page; the panel lists each one by its section ("section 3").
Word formatting (fonts, tables, pictures) is not shown, only the words. There is no area highlight on a text
document, since it has no fixed page to draw a box on.

### Frozen copies of text documents

Copies frozen before text documents could be highlighted directly are still listed and open as before
(**Open the frozen copy** at the top of the original). The assistant can still freeze a document into a PDF of its
text that never changes, when a fixed page is wanted.

- The frozen copy is evidence in its own right, with its own fingerprint, listed under the original with a "↳".
- Its first page says which file it was made from, with that file's fingerprint, and that it shows the text only.
  **The original remains the evidence**; the frozen copy is a working surface.
- **A Markdown file (`.md`)**, such as a document the assistant saved, is frozen rendered for reading: headings,
  lists, tables and emphasis are laid out, without the `#` and `|` marks, and pictures are shown by their
  description only. The first page says so. Highlight the words as they read on the copy; a quote that includes
  Markdown marks will not be found on it.
- **Comments made on the frozen copy belong to the original too.** Open the original and they are listed there,
  with where the same words are in it ("section 3 here · page 2 of the copy"). The Files tab counts them on
  both, and opening or marking the copy is logged as an access to the original.
- A frozen copy is always kept on the computer that made it, whatever the **Keep a sealed copy** setting (Settings › Cloud storage) says,
  because it cannot be made again exactly. Teammates see its record and its comments, and can freeze their
  own copy to view the pages.

## Audit log

The **Audit** tab shows what happened in the project: who did what, every step the assistant took, what was sent
to which model in each call, and which model, at which address, produced each reply. Entries cannot be edited, and each carries a fingerprint of the one before it, so a changed
or deleted entry shows. This link from entry to entry is the chain. **Verify the audit log** recomputes the chain and reports whether it is
intact, and if not, the entry and time where it stops.

One model call is not in the log: the short request that gives a new session its title. It carries only your first
message, which the session's first logged call sends to the same model anyway
(see [chapter 4](04-projects-and-reviews.md#starting-a-session)).

When a [long session is summarized for the model](04-projects-and-reviews.md#long-sessions), the log records the
call that asked for the summary, the model's reply, and an entry saying how much conversation the summary replaced
and why, with the summary's fingerprint. The calls after it list only what was sent from then on.

When the assistant [delegates a task](04-projects-and-reviews.md#delegated-tasks), the log records the hand-over
with the brief's fingerprint, then each of the helper's model calls and steps as it makes them, marked as done by a
helper on that task, each question the helper asked and who answered it (the assistant or you), with
fingerprints of both, and finally how the helper ended, how many steps it took, and fingerprints of its report and of
its whole working history.

Before December 2026, two copies of the app open on the same computer at once could split the log into two chains
for a few minutes. The check reports such a split as a side branch, with when it happened and how many entries are
on it, not as a break: every entry on both sides is intact and links to an earlier one, and none is missing. The
app now continues a single chain in that case.

The **What happened** column says each entry in a plain sentence, for example: "The AI assistant (for Rey Rodrigues)
searched “20181015-Day-1.pdf” for “exhibit”." The sentence is worked out by the app from the recorded entry by fixed
rules, with no AI model involved, so the same entry always reads the same and anyone can check it against the
entry. Documents and people are named from the identifiers in the entry. **Recorded JSON** under each sentence shows the entry
itself as a data file (JSON) that other software can read; tick **Show the recorded JSON** to show it for every row. The JSON is the record; the sentence is a reading
aid. The PDF export prints both.

### Filtering the log and opening an entry

Above the log, three filters narrow it:

- **Status**: **Failed or refused** (a model call that failed, a step of the assistant that failed, a quote the app
  refused, a file that did not match its fingerprint or its provider's hash), **Cut short or retried** (a call sent
  again after the connection dropped, a stopped assistant, a reply cut off at the output limit, a document not found
  where it was looked for) or **Completed**. The app works the status out from the entry by fixed rules, as it does
  the sentence. Entries that are not completed are marked in the **Action** column.
- **Person**: a person, with everything the assistant did for them; the assistant alone, for one person; or **The
  app**, for what it did by itself.
- **File**: type part of a document's name and choose it from the list, which shows how many entries name each
  one; with nothing typed it lists the documents named most often. It keeps every entry that names that document,
  whether it was opened, sent to a model, cited, compared or checked. Escape, or the cross in the box, clears it.

The tab reads the latest 500 entries at first, and the filters apply to those. **Load 500 older entries**, above
the log and again at its end, reads the next 500 each time it is pressed; once every entry is loaded, the end of the
log says so. In an open entry, **Next** on the last entry loaded becomes **Load older entries**: it reads them and
moves on to the next entry.

A filter that is on is drawn in the accent color, and **Clear filters** shows the whole log again.

Click a row, or the arrow at its end, to see everything recorded in that entry: the sentence, the exact time, who
acted and their identifier, the action, its status, the project, the documents it names, each recorded field, and
the whole entry as JSON with a button to copy it. **Only theirs** and **Only this file** close it and filter the log
to that person or document. **Previous** and **Next**, or the left and right arrow keys, move through the entries the
filters show.

**Place in the chain** shows the entry's fingerprint between the entry it links back to and the entry that links to
it; click either to open it, and so walk the chain by hand the way **Verify the audit log** walks it. When Verify has
passed since you opened the tab, the entry's fingerprint carries the seal, saying it was recomputed and matched. The
seal is never shown on Verify's word from an earlier visit.

## Exporting a review

**Export review** asks which kind of file you want. Either way the export is written to the audit log with the
file's SHA-256 fingerprint, so a copy can later be checked against the log. Neither kind contains the documents
themselves.

When the file is saved, the dialog shows the same fingerprint with a **Copy** button, and **Show in folder** opens
the folder it was saved to. Send the fingerprint separately from the file, for example in the covering email, and
whoever receives the file can confirm it has not changed.

### PDF report

A report to read and hand over. It contains:

- **A cover page** with who made it and when, the counts (including how far each review table has got), and whether
  the audit chain verified.
- **Findings**, grouped as confirmed, proposed and rejected, each with its quotes, the file, page and fingerprint
  behind each quote, and who decided.
- **Chronology**: the facts in date order, with their quotes and who decided, the lines marking long stretches with
  nothing on record, and the rejected facts listed apart.
- **Who's who**: each person and organization with their role, other names, quotes, and how many facts of the
  chronology name them. Rejected entries are left out.
- **Documents**: every document acquired, with its fingerprint, version, how often it was opened and which models
  received it.
- **Models and data handling**: every model this project's log shows a call to. For each: its address, whether it
  is private or public, the data-handling note that was in force when the calls were made, the app's own summary
  of the provider's policy with the date that summary was last checked, and a copy of the provider's published
  pages (see below).
- **Sessions**: every conversation in full. Each step the assistant took is listed with what it asked for and the
  first 400 characters of what came back, plus a fingerprint of the full result. Documents are not reproduced.
- **The audit trail**: this project's entries, in order.
- **An appendix** with the text of the providers' pages as copied.

**Making the PDF contacts the providers' websites.** To show what each provider said on the day of the report,
the app fetches the terms and data-handling pages of every company whose hosted model the project used. Those websites see a
request from this computer and nothing about the project. For each page the report gives the time, the size and a
fingerprint of exactly what the server returned, and the page's main text without its menus. If a page cannot be
fetched the report says so and is still made. A model on your own hardware has no page to fetch. Each fetch is an
entry in the audit log.

What the copy does and does not tell you: it shows what the provider published that day. It does not show which
terms your own account is under, or that the provider keeps to them.

### JSON data

A data file (JSON) that other software can read: the project, its findings, the facts of its chronology and the entries
of its who's who and its review tables with their answers, each with who reviewed it, the evidence records with fingerprints, this project's audit entries, and the result of verifying the
audit chain. It does not include the conversations, and making it contacts no one.
