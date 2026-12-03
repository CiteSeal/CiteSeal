# 12. Audit, evidence and export

What makes a review something you can stand behind: the **Audit** tab's record of everything that happened, the evidence record kept for every document opened, and the report you export at the end.

## Audit log

The **Audit** tab shows what happened in the project: who did what, every step the assistant took, what was sent
to which model in each call, and which model, at which address, produced each reply. Entries cannot be edited, and each carries a fingerprint of the one before it, so a changed
or deleted entry shows. This link from entry to entry is the chain. **Verify the audit log** recomputes the chain and reports whether it is
intact, and if not, the entry and time where it stops.

One model call is not in the log: the short request that gives a new session its title. It carries only your first
message, which the session's first logged call sends to the same model anyway
(see [chapter 2](02-projects-and-sessions.md#starting-a-session)).

When a [long session is summarized for the model](02-projects-and-sessions.md#long-sessions), the log records the
call that asked for the summary, the model's reply, and an entry saying how much conversation the summary replaced
and why, with the summary's fingerprint. The calls after it list only what was sent from then on.

When the assistant [delegates a task](02-projects-and-sessions.md#delegated-tasks), the log records the hand-over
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
delete; see [chapter 3](03-files.md#searching-every-document)).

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
whether a picture of it was sent (see [chapter 13](13-ai-models.md#keeping-track-of-what-was-sent)). In a shared
project it covers every member's calls, because the project's log is shared.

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
