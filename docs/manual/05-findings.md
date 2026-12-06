# 5. Findings

A finding is a conclusion drawn from the documents, with the passages that show it. The assistant proposes findings
and you confirm or reject each one; you can also write your own. The **Findings** tab lists them all. Type in **Filter
by words in a finding or its quotes**, at the top, to show only the findings that have every word you type in their
title, summary, quotes or the names of the documents they quote. The line under it says how many that is, and how
many of all the findings wait for a decision ("1 of 53 findings · 51 wait for a decision · Clear filters"). The box
and that line stay at the top while the list scrolls.

On a finding you can:

- [confirm or reject it](#confirming-or-rejecting-a-finding), and reopen it later;
- [edit or delete it](#changing-or-deleting-a-finding) once it has a decision;
- ask a model for [a second check](#a-second-check-on-a-finding) of whether its quotes support it;
- [add a finding or note of your own](#adding-your-own-finding-or-note).

The app stores a finding only if every quote appears word for word on the cited page of the stored document
(differences in spacing are ignored). Otherwise the finding is refused and the refusal is logged. Quotations in a
document the assistant saves are checked the same way, and the document is not saved until all of them are found (see
[Saving what the assistant wrote](02-projects-and-sessions.md#saving-what-the-assistant-wrote) in chapter 2).

## Findings are made on the original

A finding cites the original document, even when its quote was taken from a copy the app made. When you or the
assistant quote a formatted transcript or an OCR text version, the app checks the quote against the same page of the
document the copy was made from, and records the finding there, citing the original. If the words do not read the same
on the original's page (the transcript put them in a table, or OCR read them differently), the finding is not saved, and
the app says which page of the original to quote instead. A finding about a transcript as a whole is about its original.
Speech transcripts are the exception: a recording has no words of its own, so a finding quotes its transcript, with the
time.

What the check does and does not tell you:

- It tells you the quoted words are in the document as acquired.
- It does not tell you the summary is a fair reading of them, or that an OCR quote matches the picture. That is
  what confirming is for.

## Confirming or rejecting a finding

Every finding the assistant records waits for a person's decision. You decide on the **Findings** tab, or on a
document's screen while you read.

![Findings from the AI assistant waiting for a decision: each with its summary, its quotes checked against the document and marked as read by OCR, and Second check, Reject and Confirm](../screens/findings.png)

Each finding carries a severity, a label that is one of info, low, medium or high. Each finding on the tab shows its
title, severity, summary and quotes. Under each quote: the file, the page (or section, video frame and time, or sheet and
cells), the file's fingerprint, its version at Dropbox or OneDrive, and a **read by OCR** label where that applies.

Every finding the assistant records starts as **proposed**. A person then presses **Confirm** or **Reject**;
**Reopen** undoes either. Who decided and when is recorded. The top of the tab says how many findings still wait for a
decision; once none do, it reads **Every finding has a decision**, with how many were confirmed and rejected.

Findings are decided one at a time. The chronology and review tables can confirm every proposed entry at once, from
their **⋯** menu; the Findings tab has no such command.

You can decide while reading too: on a document's screen, each finding that quotes the document, or is about it,
is listed under **Findings** in the panel beside it ([chapter 3](03-files.md#findings-from-a-document)).

## Changing or deleting a finding

Once a finding is confirmed or rejected, you can edit or delete it. Its card in a document's panel offers **Edit** and
**Delete**, and on the Findings tab they are in its **⋯** menu, beside **Reopen**.

- **Edit** changes its title, what was found and its severity; its quotations stay as they are. A finding you wrote
  stays confirmed in your name. One the assistant or someone else wrote goes back to **proposed**, since whoever
  confirmed it confirmed its earlier words, and is confirmed again as it now reads. The audit log records what
  changed, from what to what.
- **Delete** asks first, then takes it out of the project: off the Findings tab, the document and the reports. The
  audit log keeps it whole, with who deleted it. It cannot be undone; to set a finding aside but keep it, leave it
  rejected.

## A second check on a finding

**Second check** on a finding asks an AI model whether the quoted passages bear the finding out. The app's own check
shows only that a quotation's words are on the page. You choose the model; the dialog says whether it is private or
public before anything is sent. The model is sent the finding's title and summary and each of its quotations with about 600
characters around it on its page, and answers with:

- a verdict: **Supports it**, **Supports it in part**, **Does not support it** or **Contradicts it**;
- its reasons, naming the quotations they rest on;
- **The other side**: the strongest reading against the finding, in those passages or what they leave out.

The answer is shown under the finding's quotations, with the model, who asked and when. It is labeled as a model's
reading, not a verification: it does not confirm or reject anything, and a person still decides. **Check again** asks
again, with the same model or another, and keeps only the latest answer. If the finding is changed afterwards, the
answer says that it is a reading of its earlier words. The call is in the audit log like the assistant's, with the
documents sent, and each document's record shows which model was sent its words. In a shared project teammates see the
answer with the finding. A note, which quotes nothing, has nothing to check.

## Adding your own finding or note

To record something yourself, press **Add a finding or note** and fill in a title, what you found and a severity.

![The form for your own finding, with one quote](../screens/finding-form.png)

- **With a quote:** press **Add a quote**, choose the document, give the page (or section, frame or sheet) and paste the
  words exactly as written. The app checks the quote word for word, as it does the assistant's, and refuses to save if
  it does not match. You can add several quotes.
- **Without a quote:** it is saved and marked as a **note**: something a person knows or was told (a call, a
  meeting, an observation) with no document behind it. The app cannot check a note.

You can also write a finding while reading a document, from the
[document screen](03-files.md#the-document-screen): one that quotes the words you selected, or one about the
document as a whole.

In the "What you found" box, type **@** and pick another document from the list. The mention becomes a link that
opens it; in the PDF report it is printed as the file's name. It also links the files the finding quotes (or is about)
to the file you mention, unless the finding is rejected (see [Linked files](03-files.md#linked-files)).

Only documents already opened in the project can be quoted or mentioned. If one is missing, ask the assistant to open
it or open it from the Files tab.

What you write carries your name and the time, and is recorded in the audit log. It starts as **confirmed**, because
writing it is putting your name to it; anyone who can confirm findings can still reject or reopen it. It appears with
the findings in the PDF report and the JSON export, shown as "Written by" you. In a shared project your teammates see
it like any other finding.
