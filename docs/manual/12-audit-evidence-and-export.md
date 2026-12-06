# 12. Audit, evidence and export

This chapter covers the record the app keeps of a review and how to take the review out of the app:

- the [audit log](#audit-log) of everything that happened in a project, which you can verify, filter and read entry
  by entry;
- the [evidence record](#evidence) kept for every document opened;
- [exporting a review](#exporting-a-review) as a PDF report, a Word document, an Excel workbook of the findings or
  JSON data.

## Audit log

The audit log is in the project's **⋯** menu, under **Project settings** › **Audit log**. It shows what happened in
the project: who did what, every step the assistant took, what was sent to which model in each call, and which model,
at which address, produced each reply.

Entries cannot be edited. Each carries a fingerprint of the project's entry before it, so a changed or deleted entry
shows; this link from entry to entry is the project's chain. To check it, press **Verify the audit log**. It
recomputes this project's chain, and only this project's: a problem in another project's entries does not affect the
result. It reports how many entries verify, or the entry and time where the chain stops.

In a project shared through a workspace server, the chain checked is the project's shared log, which the server keeps
for the project alone. The server numbers each entry as it takes it, so an entry this computer has not yet sent
shows a dash in place of its number and opens as **Audit entry waiting to be sent**.

This section covers [what is recorded](#what-is-recorded) and
[filtering the log and opening an entry](#filtering-the-log-and-opening-an-entry), then three points of reference:
[how splitting a file is recorded](#how-splitting-a-file-is-recorded), [why entry numbers skip](#why-entry-numbers-skip)
and [the chain before December 2026](#the-chain-before-december-2026).

### What is recorded

The **What happened** column says each entry in a plain sentence, for example: "The AI assistant (for Rey Rodrigues)
searched “20181015-Day-1.pdf” for “exhibit”." The app works the sentence out from the recorded entry by fixed rules,
with no AI model involved, so the same entry always reads the same and anyone can check it against the entry. Documents
and people are named from the identifiers in the entry. The entry itself, as a data file (JSON) that other software can
read, is in its details, which open from the arrow at the end of its row. The JSON is the record; the sentence is a
reading aid. The PDF report prints both.

The **Action** column names the kind of entry in a word or two, such as **Opened**, **Added**, **Made from a
document**, **Sent to model** or **Finding recorded**. The code the entry records (`evidence.access`,
`evidence.acquire`, `evidence.derive` and so on) shows when you point at the label, in the entry's details beside the
label, and under the label in the PDF report; it is what the entry's JSON holds.

What the app does by itself is credited to **The app**, never to a person. When it does it for someone, such as reading
a folder for the [automated checks](11-automated-checks.md) after a folder is added, or reading new files into the
search index when someone searches, the **Actor** column says **The app (for Rey Rodrigues)** and the sentence says so:
"The app read “/Civil suit/51-Affidavit.pdf” from a folder on this computer for Rey Rodrigues and recorded it (425.0 KB,
SHA-256 …); it read the same both times it was read." A file in a folder on this computer is fingerprinted when the
folder is listed and again when the file is read; the two must match, or the file changed while it was read and is not
accepted. A file from Dropbox or OneDrive is checked against the fingerprint the storage service reports instead:
"…; it matched the provider's own hash." Entries written by earlier versions of the app credit these reads to the
person who ran the check or added the folder, as they were recorded.

When the assistant [delegates a task](02-projects-and-sessions.md#delegated-tasks), the log records:

- the hand-over, with the brief's fingerprint;
- each of the helper's model calls and steps as it makes them, marked as done by a helper on that task;
- each question the helper asked and who answered it (the assistant or you), with fingerprints of both;
- how the helper ended, how many steps it took, and fingerprints of its report and of its whole working history.

When a [long session is summarized for the model](02-projects-and-sessions.md#long-sessions), the log records the call
asking for the summary, the model's reply, and an entry saying how much conversation the summary replaced and why, with
the summary's fingerprint. Later calls list only what was sent from then on.

A call that carried pictures says how many, and how many of them were small, for example "and 6 pictures (4 small)".

One model call is not in the log: the short request that gives a new session its title. It carries only your first
message, which the session's first logged call sends to the same model anyway (see
[chapter 2](02-projects-and-sessions.md#starting-a-session)).

### Filtering the log and opening an entry

Above the log, three filters narrow it:

- **Status**: **Failed or refused** (a model call that failed, a step of the assistant that failed, a quote the app
  refused, a file that did not match its fingerprint or the storage service's own fingerprint of it), **Cut short or
  retried** (a call sent again after the connection dropped, a stopped assistant, a reply cut off at the output limit,
  a document not found where it was looked for) or **Completed**. The app works the status out by fixed rules, as it
  does the sentence. Entries that are not completed are marked in the **Action** column.
- **Person**: choose one of these:
  - a person, with everything the assistant did for them;
  - the assistant alone, for one person;
  - **The app**, for what it did by itself.
- **File**: type part of a document's name and choose it from the list, which shows how many entries name each one;
  with nothing typed, it lists the documents named most often. It keeps every entry that names that document, whether
  it was opened, sent to a model, cited, compared or checked. Escape, or the cross in the box, clears it.

The tab reads the latest 500 entries at first, and the filters apply to those. **Load 500 older entries**, above the
log and again at its end, reads the next 500 each time; once every entry is loaded, the end of the log says so. In an
open entry, **Next** on the last entry loaded becomes **Load older entries**: it reads them and moves on to the next
entry.

A filter that is on is drawn in the accent color; **Clear filters** shows the whole log again.

Click a row, or the arrow at its end, to see everything recorded in that entry: the sentence, the exact time, who acted
and their identifier, the action, its status, the project, the documents it names, each recorded field, and the whole
entry as JSON with a button to copy it. **Only theirs** and **Only this file** close it and filter the log to that
person or document. **Previous** and **Next**, or the left and right arrow keys, move through the entries the filters
show.

**Place in the chain** shows the entry's fingerprint between the entry it links back to and the entry that links to
it. Click either to open it, and so walk the chain by hand the way **Verify the audit log** walks it. When the
verification has passed since you opened the tab, the entry's fingerprint carries the seal, meaning it was recomputed
and matched. The seal is never shown on the strength of a verification from an earlier visit.

### How splitting a file is recorded

Splitting a file into documents (see [chapter 3](03-files.md#files-that-hold-several-documents)) writes one entry for
each document made, for example: "Rey Rodrigues made pages 3 to 5 of “20181015-Day-1.pdf” a document of its own, titled
“State's Exhibit 302”, recorded as “… .pdf” (SHA-256 …); the boundaries were drawn by a person." The last clause says who
proposed the boundaries: **the app's detector proposed the boundaries** (taken exactly as proposed), **the boundaries
were drawn by a person** (you changed the pages or the title, or split or merged them), or **the assistant proposed the
boundaries**. When you used a title a model read from the first page, the entry goes on: "; the title was read from the
first page by Qwen Token Plan · deepseek-v4.1-flash-1017 and accepted by a person." Each page picture sent for that is
its own entry, "sent page 164 of “Exhibits Volume 13.pdf” as a picture, to read its exhibit label to …", with the
model's answer recorded as a suggestion for a person to decide on. Looking for the documents in a file, and each time it
is opened for that, are recorded like any other reading of it ("to look for the documents inside it", "to split it into
documents"). A part's export lists the pages and file it was cut from (see
[chapter 3](03-files.md#files-that-hold-several-documents)).

### Why entry numbers skip

In a project that is not shared, the **#** column is the entry's number in the whole log of this computer, which also
holds entries that belong to no project (the app starting, a change of settings) and entries of other projects. So
the numbers of one project's entries can skip, and the highest can be larger than the count above the log.

### The chain before December 2026

On this computer, each project's entries have had a chain of their own since December 3, 2026.
A project's entries from before then are each checked against their own fingerprint and counted, so one that was
changed or removed still shows, but their order among themselves is not checked; the result says how many there are.

Before December 2026, two copies of the app open on the same computer at once could split the log into two chains for a
few minutes. **Verify the audit log** reports such a split as a side branch, with when it happened and how many
entries are on it. It does not report a break: every entry on both sides is intact and links to an earlier one, and
none is missing. The app now continues a single chain in that case.

## Evidence

Every document opened is recorded as evidence, whoever opens it: you, the assistant, a search reading folders on this
computer, or the automated checks. Opening a document:

1. reads it from its source, without changing it;
2. computes its SHA-256 fingerprint;
3. compares it with the fingerprint Dropbox or OneDrive reports, where it gives one the app can recompute;
4. writes a chain-of-custody entry, a record of who handled the file: who, when, which file, which version, which
   fingerprint.

### No copies are kept, unless you ask

By default the app does not keep documents on this computer. To keep them, turn on **Keep a sealed copy of every
document opened**, described at the end of this section. Without it, a document is held only while a session step is
reading it and is deleted when the step ends. A document you open on the document screen is held while it is open on any
screen, so moving through it does not fetch it again, and deleted when you close it. The next time it is needed, the app
reads it from its source again and checks it against the fingerprint on record. If the file has changed, the app refuses to
read past the change, says so, and records it; opening the file again records the new version as a separate entry.

What does stay on this computer:

- what the assistant quoted or repeated in the conversation;
- the fingerprints and the audit log;
- the copies the app made itself (OCR text, formatted transcripts, speech transcripts, frozen PDFs and captured frames),
  which could not be made again word for word. The documents split from a PDF are kept too; they can be made again
  exactly from the file, which is not so for the others;
- the search index, which holds the text of every document the app has read, including cloud files the automated
  checks downloaded, and which you can delete (see [chapter 3](03-files.md#searching-every-document)).
- with search by meaning on, the passages of those documents and of the app's transcripts, with their vectors,
  deleted when you turn it off (see [chapter 3](03-files.md#search-by-meaning)).

Turn on **Keep a sealed copy of every document opened** under Settings › Cloud storage if you need the original to
survive being changed or deleted at its source. Each document opened from then on is also stored read-only here. The
stored copy is re-checked against its fingerprint every time it is read, so a damaged or altered copy is caught. If
the file later changes in the cloud, opening it again creates a new record; the earlier one is kept.

### Every time a document is opened

Each time a document is opened, read, searched, compared or looked at, whether by you, the assistant, a search reading
folders on this computer or the automated checks, an entry is written to the audit log with:

- the document and its fingerprint, and which tool read it;
- the person it was done for (for the assistant, the person the session is running for);
- for the assistant, the model and its provider's address, marked private or public;
- the name and network addresses of the computer it happened on.

A document saved with a [password to open](14-file-types.md#documents-saved-with-a-password-to-open) gets one more
entry when it is opened with its password, saying so. The password itself is never written to the log.

The addresses recorded are the computer's own network addresses and its public internet address. On a workspace
server, the server also stamps each entry with the address it saw the computer calling from, which the app on your
computer cannot alter.

The public address comes from a lookup service, `icanhazip.com`, run by Cloudflare. That service sees only that your
computer asked: no document, user or project detail is sent. It is asked at most once every ten minutes during a
session; if it cannot be reached, the address is recorded as unknown and the session carries on. It is not asked at
all when a session uses a private model and only folders on this computer. Whoever installs the app can point it at a
different service or turn the lookup off; the [repository README](../../README.md) explains how.

The audit log also records, for each document, which AI models received its content, marked private or public, and
whether a picture of it was sent (see [chapter 13](13-ai-models.md#keeping-track-of-what-was-sent)). In a shared
project it covers every member's calls, because the audit log is shared.

## Exporting a review

**Export review…** asks which kind of file you want: a PDF report, the same report as a Word document, an Excel
workbook of the findings, or JSON data. Whichever you choose, the export is written to the audit log with the file's
fingerprint, so a copy can later be checked against the log. None of them contains the documents themselves.

Parts of a review have exports of their own, described in their chapters:

- a session, as a PDF or a Word document ([chapter 2](02-projects-and-sessions.md#exporting-a-session));
- a document with its comments, as a PDF or a Word document
  ([chapter 3](03-files.md#exporting-a-documents-comments));
- a scan, as a PDF that can be searched ([chapter 3](03-files.md#a-searchable-pdf-of-a-scan));
- the chronology, as a PDF, a Word document or a CSV ([chapter 6](06-chronology.md#exporting-the-chronology));
- a review table, as an Excel workbook or a CSV ([chapter 7](07-review-tables.md#exporting-a-review-table)).

When the file is saved, the dialog shows the same fingerprint with a **Copy** button, and **Show in folder** opens the
folder it was saved to. Send the fingerprint separately from the file, for example in the covering email, so whoever
receives the file can confirm it has not changed.

### PDF report

A report to read and hand over. It contains:

- **A cover page** with who made it and when, the counts (including how far each review table has got), and whether
  the project's chain verified.
- **Findings**, grouped as confirmed, proposed and rejected, each with its quotes, the file, page and fingerprint
  behind each quote, and who decided.
- **Chronology**: the facts in date order, with their quotes and who decided, the lines marking long stretches with
  nothing on record, and the rejected facts listed apart.
- **Who's who**: each person and organization with their role, other names, quotes, and how many facts of the
  chronology name them. Rejected entries are left out.
- **Documents**: every document acquired, with its fingerprint, version, how often it was opened and which models
  received it.
- **Models and data handling**: every model this project's audit log shows a call to, each with its address, whether it is
  private or public, the data-handling note in force when the calls were made, the app's own summary of the
  provider's policy with the date that summary was last checked, and a copy of the provider's published pages (see
  below).
- **Sessions**: every conversation in full. Each step the assistant took is listed with what it asked for and the first
  400 characters of what came back, plus a fingerprint of the full result. Documents are not reproduced.
- **The audit log**: this project's entries, in order, each as its sentence with who, when and the start of its
  hash. The fields each entry records are left out, so that a long review's log still prints: they are in the JSON
  export, and in the app's audit log.
- **An appendix** with the text of the providers' pages as copied.

**Making the PDF contacts the providers' websites.** To show what each provider said on the day of the report, the app
fetches the terms and data-handling pages of every company whose hosted model the project used. Those websites see a
request from this computer and nothing about the project. For each page the report gives the time, the size, a
fingerprint of exactly what the server returned, and the page's main text without its menus. If a page cannot be
fetched, the report says so and is still made. A model on your own hardware has no page to fetch. Each fetch is an
entry in the audit log.

The copy shows what the provider published that day. It does not show which terms your own account is under, or that
the provider keeps to them.

### Word report

The PDF report's contents as a Word document, to edit or paste from. It has the same sections in the same order, with
headings, tables and quotations as Word's own, fingerprints in a monospace face, and a line at the foot of each page
with its number. The PDF's colors and layout are not carried over.

**Making the Word report contacts the providers' websites too.** It is written from the same pages the PDF is printed
from, so it also copies the providers' data-handling terms as of now: the app fetches the same pages, and each fetch is
an entry in the audit log, as described under [PDF report](#pdf-report).

Hand over the PDF when the report must not be changed; the audit log records the fingerprint of whichever you saved.

### Excel workbook of findings

The findings, to sort, filter and share as a spreadsheet, in two sheets:

- **Findings**: one row each, numbered, with its title, status, severity and summary, how many quotations back it (a
  note has none), who recorded it and when, and who decided it and when. Confirmed findings come first, then those
  still to decide, then those rejected; within each, the most severe first.
- **Quotations**: one row for every quotation behind them, with the finding's number and title, the words quoted,
  the document, where in it (the page, section, frame and time, or sheet and cells), whether it was read by OCR, and
  the document's fingerprint and version.

Making it contacts no one. The audit log notes how many findings and quotations it holds.

### JSON data

A data file (JSON) that other software can read. It holds the project; its findings, the facts of its chronology, the
entries of its who's who and its review tables with their answers, each with who reviewed it; the evidence records
with fingerprints; this project's audit entries; and the result of verifying the chain. It does not include the
conversations, and making it contacts no one.
