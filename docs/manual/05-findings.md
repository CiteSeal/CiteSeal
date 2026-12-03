# 5. Findings

A finding is a conclusion drawn from the documents, with the passages that show it. The assistant proposes findings and you confirm or reject each one; you can also write your own. The **Findings** tab lists them all.

The app stores a finding only if every quote appears word for word on the cited page of the stored document
(differences in spacing are ignored). Otherwise the finding is refused and the refusal is logged. Quotations in a
document the assistant saves are checked the same way, and the document is not saved until all of them are found (see
[Saving what the assistant wrote](02-projects-and-sessions.md#saving-what-the-assistant-wrote) in chapter 2).

![Findings: a person's note, a person's finding with a quote, and one from the AI assistant](../screens/findings.png)

Each finding on the tab shows its title, severity, summary and quotes. Under each quote: the file, the page (or
section, or video frame and time), the file's SHA-256 fingerprint (a code that changes if a single character of the
file changes), its version at Dropbox or OneDrive, and a **read by OCR** label where that applies.

Every finding starts as **proposed**. A person then presses **Confirm** or **Reject**; **Reopen** undoes either. Who
decided and when is recorded. The top of the tab says how many findings still wait for a decision; once none do, it
reads **Every finding has a decision**, with how many were confirmed and rejected.

What the check does and does not tell you:

- It tells you the quoted words are in the document as acquired.
- It does not tell you the summary is a fair reading of them, or that an OCR quote matches the picture. That is
  what confirming is for.

## Adding your own finding or note

Not everything worth recording comes from the AI assistant. Press **Add a finding or note** and fill in a title, what
you found and a severity.

![The form for your own finding, with one quote](../screens/finding-form.png)

- **With a quote:** press **Add a quote**, choose the document, give the page (or section, or frame) and paste the
  words exactly as written. The app checks the quote word for word, as it does the AI assistant's, and refuses to
  save if it does not match. You can add several quotes. Only documents already opened in the project are listed; if
  one is missing, ask the assistant to open it or open it from the Files tab.
- **Without a quote:** it is saved and marked as a **note**: something a person knows or was told (a call, a
  meeting, an observation) with no document behind it. The app cannot check a note.

You can also write a finding while reading a document, from the
[file review screen](03-files.md#the-file-review-screen): one that quotes the words you selected, or one about the
document as a whole.

In the "What you found" box, type **@** and pick another document from the list. The mention becomes a link that
opens it; in the PDF report it is printed as the file's name. Only documents already opened in the project can be
mentioned.

What you write carries your name and the time, and is recorded in the audit log. It starts as **confirmed**, because
writing it is putting your name to it; anyone who can confirm findings can still reject or reopen it. It appears with
the findings in the PDF report and the JSON export, shown as "Written by" you. In a shared project your teammates see
it like any other finding.
