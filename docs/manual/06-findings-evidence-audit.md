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

1. downloads it, read-only;
2. computes its SHA-256 fingerprint;
3. compares it with the fingerprint the provider reports, where the provider gives one the app can recompute;
4. stores a read-only copy on this computer under that fingerprint;
5. writes a chain-of-custody entry: who, when, which file, which version.

The **Sent to** column shows which AI models received each document's content, marked private or public, and
whether a picture of it was sent (see [chapter 2](02-ai-models.md#keeping-track-of-what-was-sent)). It reflects
model calls made from this computer; in a shared workspace, teammates' calls are in the audit log.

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
