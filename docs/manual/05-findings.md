# 5. Findings

A finding is a conclusion drawn from the documents, with the passages that show it. The assistant proposes findings and you confirm or reject each one; you can also write your own. The **Findings** tab lists them all.

The app stores a finding only if every quote
appears word for word on the cited page of the stored document (differences in spacing are ignored). If a quote
does not match, the finding is refused and the refusal is logged. Quotations in a document the assistant saves are
checked the same way, and the document is not saved until all of them are found (see
[Saving what the assistant wrote](02-projects-and-sessions.md#saving-what-the-assistant-wrote) in chapter 2).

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

## Adding your own finding or note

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
[file review screen](03-files.md#the-file-review-screen): one that quotes the words you selected, or one about the document as
a whole.

In the "What you found" box, type **@** to mention another document, then pick it from the list. The mention
becomes a link that opens that document. Only documents already opened in the project can be mentioned. In the PDF
report a mention is printed as the file's name.

What you write carries your name and the time, starts as **confirmed** because writing it is putting your name to
it, and is recorded in the audit log. Anyone who can confirm findings can still reject or reopen it. It appears in
the PDF report and the JSON export with the findings, shown as "Written by" you. In a shared project your teammates
see it like any other finding.
