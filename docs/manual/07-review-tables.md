# 7. Review tables

A **review table** asks the same questions of many documents. The documents are its rows, the questions its columns,
and each cell holds one document's answer to one question, with the passage that gives it. Use one to compare leases,
contracts, invoices or statements side by side: when each ends, what it costs, which law governs it.

The assistant fills the table in and you confirm or reject each answer. You can also write an answer yourself,
[give rows to teammates](#giving-rows-to-teammates) and [export the table](#exporting-a-review-table) to Excel or CSV.

![A review table of four leases: dates, rents, governing law and consent to assign, with a seal on confirmed answers and an open ring on proposed ones, and one answer opened beside the table with its quotation](../screens/review-table.png)

## Setting up a table

On the **Review** tab, choose what to start from. A project with no table yet offers sets of
questions for the most common reviews: **Contracts**, **Leases**, **Invoices and payments**, **Correspondence** and
**Expert reports**, each listing its questions. **Your own questions** starts a blank table. Your choice fills in the
table's form with a name and questions, which you can change, add to or remove before the table is made; the choice
itself is not kept. To make another table later, choose **New table…** from the **⋯** menu beside **Fill with the
assistant…**; it starts blank.

Each question has a **heading**, which the column shows ("Term"), the question itself as you would ask a teammate
("When does the lease end?"), and the form its answer takes:

- **Words**, for a short answer in the document's terms;
- **Yes or no**;
- **Date**, written as the chronology writes one: `2019`, `2019-03` or `2019-03-04`;
- **Number**, digits alone (`125000` or `2.5`). Put the unit in the question: "What is the monthly rent, in USD?"

Then choose the table's documents (see [Choosing the documents](#choosing-the-documents) below) and press **Create table**.

### Asking the assistant to make one

In a session, ask in your own words: "Make a table of the leases in the Leases folder: when
each ends, the monthly rent, and whether the tenant may assign." The assistant sets up a heading, a question and a form
of answer for each column, adds the files or whole folders you named, and says what it made. It first checks for a
table that already asks those questions, and two tables cannot share a name. The table appears on the Review tab with
every cell empty, yours to change like any other. The audit log records that the assistant made it, in which session,
and on whose behalf. The assistant does not change a table's questions afterward: use **Edit…** for that.

## Filling a table

A table with no answers yet offers the next step where **Fill with the assistant…** will be. With more than three
documents that is **Try on the first 3…**, to test the questions on a few documents before running them all, beside
**Fill all…**. Once there are answers, **Fill with the assistant…** fills every open cell. Each opens a new session with
the request written in, for you to change or send.

The assistant opens each file and answers each open cell from that file alone, quoting the passage that gives the
answer. Each quote is checked word for word against the stored page, as a finding's is. An answer whose quote is not on
the page, or not in that row's file, is refused. When a file does not answer a question, the cell says **Not stated**.
Every answer starts as **proposed**. With many documents, the assistant hands batches of rows to helpers.

To fill only some documents, tick their rows and press **Fill 2 rows…** (or however many you chose). Check those
answers, change a question with **Edit…** if it misses, then fill the rest.

## Checking the answers

Each cell shows its answer and a mark: an open ring for proposed, the seal for confirmed, a struck
ring for rejected. Each column's heading says how many of its answers are confirmed, and carries the seal once all are;
when every answer in the table is confirmed, the line above it says so. Click a cell to open it beside the table, with
the question, the answer, the passage it quotes and who gave it. There you can **Confirm**, **Reject** or **Reopen**,
which puts it back to proposed; Escape closes the cell. After a decision the next proposed answer opens, reading
across and then down.

**Confirm 12 proposed answers…**, in the **⋯** menu beside **Fill with the assistant…**, confirms every proposed answer
the table shows (the number is how many that is; with a filter on, only those), and **Undo**, on the line above the
table, puts that batch back right afterward. The marks the table uses (proposed, confirmed, rejected) are explained at
the right of that line; it works as it does for
[the chronology](06-chronology.md#checking-the-facts).

The assistant never changes a confirmed answer. A rejected or proposed answer can be answered again, and the new answer
replaces it. The audit log keeps every answer given.

## Writing an answer yourself

In the opened cell, press **Answer it yourself** (on a cell with no answer) or
**Write the answer** (on a cell that has one). Give the answer in the question's form, or tick **The document does
not say**. Paste the words that give the answer, with their page; the app checks them against that file, or its OCR
text, before it keeps the answer. A file no one has opened yet is opened then. Passages already quoted stay unless
you untick them. An answer you write carries your name and starts as confirmed.

## Changing or deleting a table

**Edit…**, beside the table's name, renames it, adds, reorders or removes questions, and adds
or removes documents (see [Choosing the documents](#choosing-the-documents)). Before saving, the dialog says what the
change will cost:

- Removing a question or a document deletes its answers.
- Changing a question's wording or form keeps its answers, but marks them with a dashed ring as answers to the earlier
  question. They count as still to answer: they cannot be confirmed as they are, and filling the table answers them
  again.
- A document added later has empty cells. Filling the table answers only those and leaves confirmed answers as they
  are.

**Delete table…**, in the same dialog, deletes the table and its answers for everyone on the project. The documents are
not touched.

## Finding your way

Type in the box to show only the documents whose name or folder contains the words. Tick **Only
rows not yet confirmed** to hide rows whose every answer is confirmed. Click a document's name to open it. The table
scrolls in a box of its own, down and sideways: the table's name, the filters and the count above it stay where they
are, the questions stay at the top of the box and the **Document** column at its left. A long table is drawn as you
scroll: the first 100 documents at once, more as you near the end of them.

## Choosing the documents

The **Documents** part of the dialog lists every file in the project's folders, opened or not: the same files the Files
tab lists. They are grouped by folder, the files at the top of the project's folder first, then each folder inside it.
The files unpacked from a ZIP archive that has been read are listed too, each a row of its own, grouped under the
archive's name as if it were a folder (see [chapter 14](14-file-types.md#zip-archives)). An archive not yet read lists
only itself; its row's document is the list of the files in it.

![The documents of a review table: every file in the project's folders, grouped by folder, with a checkbox on each folder that chooses all of its files](../screens/review-table-documents.png)

- **Tick a file** to make it a row, or **tick a folder** to choose every file in it. A folder with some of its files
  chosen shows a dash and says how many ("2 of 5").
- **Filter by name or folder** to narrow the list, then press **Choose all shown** or **Clear shown** to choose or drop
  every file the filter shows.
- **Nothing is downloaded to make a table.** A file is opened, and so fingerprinted and put on record, only when its
  answers are filled in (by the assistant or by you) or when you click its name in the table. A table of hundreds of
  files in Dropbox or OneDrive is ready at once.
- **The copies the app makes for itself are not listed.** These are OCR text, a transcript and a frozen PDF.
  Choose the original; its answers may quote either.
- **The list follows the project's folders.** Adding a folder on the **Sources** tab lists its files straight away,
  with all the folders inside it; removing a folder removes them from the list, even while the dialog is open.
- **A row whose file has gone** (its folder was removed from the project, or the file was moved or deleted) stays in
  the table with its answers. The list marks it "No longer in the project's folders"; untick it to take it out.
- A note under the list names any folder this computer cannot reach now, such as a Dropbox folder not shared with your
  account; its files are not listed until it can be reached. Very large projects list the first 5,000 files.

## Giving rows to teammates

You can share a large table out among the project's members. Tick the rows (or the box at the top of the Document column
for every row shown), then choose a member of the project in **Give to…** on the line above the table: each row then
shows "Given to" them under its document's name. **Nobody** takes rows back. **Rows** beside the filters shows
everyone's rows, those given to you, those given to nobody, or a teammate's. Who a row is given to is shared with the
team and noted in the audit log; it does not stop anyone else answering or confirming the row. A row taken out of the
table is given to nobody.

## Exporting a review table

Choose **Export…** from the **⋯** menu beside **Fill with the assistant…**, then:

- **Excel workbook**, with three sheets. **Answers** is the table as shown, each answer beside its status; numbers go
  in as numbers, so they can be added up. **Quotations** has one row per quoted passage, with its page, fingerprint,
  who answered and who confirmed. **About** lists the questions as asked.
- **CSV**, the table alone.

Neither includes the documents. Each export is written to the audit log with the file's fingerprint. The project's PDF
report counts each table's answers on its cover page, and its JSON export includes every table with its answers (see
[Exporting a review](12-audit-evidence-and-export.md#exporting-a-review)).
