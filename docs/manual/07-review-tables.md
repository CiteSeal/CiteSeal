# 7. Review tables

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

## Choosing the documents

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

## Exporting a review table

Choose **Export…** from the **⋯** menu beside **Fill with the assistant…**, then:

- **Excel workbook**, with three sheets. **Answers** is the table as shown, each answer beside its status; numbers go
  in as numbers, so they can be added up. **Quotations** has one row for each passage quoted, with its page,
  fingerprint, and who answered and who confirmed. **About** lists the questions as they were asked.
- **CSV**, the table alone.

Neither includes the documents. Each export is written to the audit log with the file's fingerprint. The project's PDF
report counts each table's answers on its cover page, and its JSON export includes every table with its answers (see
[Exporting a review](12-audit-evidence-and-export.md#exporting-a-review)).
