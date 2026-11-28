# 6. Findings, evidence and the audit log

## Findings

A finding is a statement by the reviewer backed by one or more quotes. The app stores a finding only if every quote
appears word for word on the cited page of the stored document (differences in spacing are ignored). If a quote
does not match, the finding is refused and the refusal is logged.

On the **Findings** tab each finding shows its title, severity, summary and quotes. Under each quote: the file, the
page (or section, or video frame and time), the file's SHA-256 fingerprint, its version at the provider, and a
**read by OCR** label where that applies.

Every finding starts as **proposed**. A person then presses **Confirm** or **Reject**; either can be undone with
**Reopen**. Who decided and when is recorded.

What the check does and does not tell you:

- It tells you the quoted words are in the document as acquired.
- It does not tell you the summary is a fair reading of them, or that an OCR quote matches the picture. That is
  what confirming is for.

## Evidence

The **Evidence** tab lists every document the reviewer has opened. Opening a document:

1. reads it from its source, read-only;
2. computes its SHA-256 fingerprint;
3. compares it with the fingerprint the provider reports, where the provider gives one the app can recompute;
4. writes a chain-of-custody entry: who, when, which file, which version, which fingerprint.

### No copies are kept, unless you ask

By default the app does not keep documents on this computer. A document is held only while a review step is
reading it and is deleted when the step ends. The next time it is needed, the app reads it from its source again
and checks it against the fingerprint on record. If the file has changed, the app refuses to read past the change,
says so, and records it; opening the file again records the new version as a separate entry.

What does stay on this computer is what the reviewer quoted or read aloud in the conversation, the fingerprints,
and the logs.

Turn on **Keep a sealed copy of every document opened** on the Evidence tab if you need the original to survive
being changed or deleted at its source. Each document opened from then on is also stored read-only here.

**Check every document against its fingerprint** re-reads each document (or re-hashes its kept copy) and reports
any that no longer match.

### Every time a document is opened

Each time the reviewer opens, reads, searches, compares or looks at a document, an entry is written to the audit
log with:

- the document and its fingerprint, and which tool read it;
- the person the review is running for;
- the model and its provider's address, marked private or public;
- the name and network addresses of the computer it happened on.

The **Opened** column counts these and shows the most recent. The addresses recorded are the computer's own
network addresses and its public internet address. On a workspace server, the entry also records the address the
server saw the computer calling from.

The public address is found by asking a lookup service, `icanhazip.com`, which is run by Cloudflare. That service
sees that your computer asked and nothing else: no document, user or project detail is sent. It is asked at most
once every ten minutes during a review, and if it cannot be reached the address is recorded as unknown and the
review carries on. It is not asked at all when a review uses a private model and only folders on this computer.
Whoever installs the app can name a different service, or turn the lookup off, with
`CITESEAL_PUBLIC_IP_URL` (set it to `off`). In a shared workspace the server also stamps each entry with the
address the report arrived from, which the desktop cannot alter.

### Text versions of documents read by OCR

When a document is read by OCR, the app also saves the result as a plain-text file. That file is evidence in its
own right: it has its own fingerprint, is listed under the original with a "↳", and records which document and
which recogniser it was made from. It can be opened, searched and quoted like any other document, and quotes from
it keep the **read by OCR** label.

Opening a text version is always recorded against the original as well, so the original's **Opened** count and
audit trail include every use of its text version.

The **Sent to** column shows which AI models received each document's content, marked private or public, and
whether a picture of it was sent (see [chapter 2](02-ai-models.md#keeping-track-of-what-was-sent)). In a shared project it
covers every member's calls, because the project's log is shared.

The stored copy is re-checked against its fingerprint every time it is read, so a damaged or altered copy is
caught. If the file later changes in the cloud, opening it again creates a new record; the earlier one is kept.

## Audit log

The **Audit log** tab shows what happened in the project: who did what, every step the reviewer took, what was sent
to which model in each call, and which model and endpoint produced each reply. Entries cannot be edited and each is chained to the one before it, so
removing or changing an entry breaks the chain. The verify button recomputes the chain and reports whether it is
intact.

## Exporting a review

**Export review** saves one file (JSON) containing the project, its findings with who reviewed them, the evidence
records with fingerprints, this project's audit entries, and the result of verifying the audit chain. The export
itself is logged. It does not include the document copies or the conversations.
