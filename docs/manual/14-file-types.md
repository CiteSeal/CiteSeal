# 14. Documents, pictures, video and sound

Every file the assistant opens, whatever its type, is acquired (read from its source and recorded) and given a
fingerprint. What differs is how much of it
the assistant can read.

| Kind of file | How it is read | Can be quoted in a finding |
|---|---|---|
| PDF with text, Word (.docx and .doc, see below), and any plain-text file: text, CSV, HTML, source code, scripts, logs | The text is taken from the file. A page that is a scan, or whose text is a poor reading, is read by OCR instead (see [below](#text-read-by-ocr)). | Yes |
| Email: a message (.eml, Outlook .msg) or a mailbox (.mbox) | Each message's headers and body; its attachments open as documents of their own (see below). | Yes |
| Spreadsheet: Excel (.xlsx, .xlsm, .xls) or OpenDocument (.ods) | Each sheet's cells, row by row, with its formulas, comments and what it keeps hidden (see below). | Yes, with the sheet and cells |
| Scanned PDF, photograph or screenshot of a document (PNG, JPEG, WebP, BMP, GIF, HEIC) | Read by text recognition (OCR) on this computer: the app reads the printed text in the picture or scan. | Yes, labeled "read by OCR" |
| Photograph of something else | The details stored inside the file (such as its author, dates and the software that made it), and the model can look at it. | No (see below) |
| Video (MP4, MOV, WebM) | Up to 40 frames spread across the video, no closer than a second apart, with on-screen writing read by OCR; the model can look at frames. What is said is read once you make a speech transcript. | On-screen writing, labeled with frame and time; speech, from its transcript |
| Sound recording (MP3, WAV, M4A, AAC, OGG, Opus, FLAC) | Not read until you make a speech transcript: the app writes out what is said, on this computer. You can play it in the app. | Yes, from the speech transcript, with the time |
| Handwriting | OCR is unreliable, and so is a handwritten number on a sticker; the model looks at the picture and reads it itself. | Only from a formatted transcript (see below) |
| Anything else (archives, older PowerPoint files) | Acquired and fingerprinted; the stored details where available. | No |

## Word documents

A Word document, whether a `.docx` (Word 2007 and later) or a `.doc` (Word 97 to 2003), is read as Word shows it, in
sections like any text document:

- **The main text**, with each field as its result: a date field reads as the date, not as its code. In a `.docx`
  each paragraph, a table cell's too, is followed by a blank line; in a `.doc` a table's cells are separated by tabs,
  a row to a line.
- **Footnotes, endnotes, headers and footers** follow the main text, each under a heading of its own
  (`--- Footnotes ---`), and so do a `.doc`'s text boxes; a `.docx`'s text boxes are read where they stand.
- **Comments** come last, under `--- Comments ---`, each with its author. A `.docx` comment also says when it was
  made and the words it is on: `J. Smith, 2023-04-02 10:15, on “Either party may terminate”: Not in the signed copy`.
  A `.doc` keeps only the place a comment is attached, so it gives the few words just before it: `J. Smith, after
  “…the Buyer.”: Paid twice`.
- **What the file keeps that Word does not show as ordinary text** is never run in with the rest:
  - **tracked changes.** Text deleted while changes were tracked is still in the file. It is shown as ⟦deleted: …⟧,
    and inserted text as ⟦inserted: …⟧; in a `.docx`, text moved with changes tracked as ⟦moved from here: …⟧ where
    it was and ⟦moved here: …⟧ where it went;
  - **hidden text**, formatted not to show or print, as ⟦hidden: …⟧.

  The text then starts with a line saying which of these the document has. Quote such text with its brackets, as
  it reads.

Formatting, pictures and embedded objects are not read. Neither is a Word 6.0/95 file; the app says so, and the file
is still acquired and fingerprinted. A `.doc` that is really a web page or plain text, as some programs save one, is
read as text.

### Documents saved with a password to open

A Word document or an Excel workbook can be saved with a **password to open**. Such a file is encrypted, so nothing
in it can be read without the password. Open it on the document screen and the app asks for the password. Give the
right one and the document is read like any other.

- A password that opens the document is kept for the project on this computer, encrypted, like the app's other
  secrets. Every document of the project that opens with it is read from then on without asking: on the document
  screen, in search, by the automated checks and by the assistant.
- A password that does not open the document is refused and not kept. What you typed stays in the field, so it can
  be put right.
- The password is never sent to a workspace server, so a teammate who opens the same document enters it on their own
  computer. It is never written to the audit log either, which records only that the document was opened with its
  password.
- A document encrypted in a way the app does not read cannot be opened with any password; the app says "This
  document is encrypted in a way the app does not read" and names the method. It is still acquired and fingerprinted.
- A password that only stops a document being changed (Word's "restrict editing", or Excel's protection of a sheet or
  of the workbook's structure) is not a password to open. Such a file is not encrypted and is read like any other.

Earlier versions of the app could not read a document saved with a password to open at all.

Earlier versions of the app read a `.docx` without its notes, headers and comments; they left out deleted and
moved-away text without saying so, and ran hidden text in with the rest. A `.docx` read that way is read again the
next time it is opened or an automated check runs. An ordinary document reads as before, so its sections keep their
numbers; one with line breaks within paragraphs used to have those lines run together, and now keeps them apart, so a
section may start a few words earlier or later than before.

## Email

An email is read as its headers (From, To, Cc, Bcc, Date, Subject, and a list of its attachments) and then its body:

- **`.eml`**, a message as mail programs save it. Its text is taken from the plain-text part, or, when there is only
  HTML, as a reader of the HTML sees it. Names and subjects in other alphabets and character sets read as written.
- **`.msg`**, a message saved from Outlook. Where Outlook kept the headers the message arrived with, the addresses
  and the Date are read from them, as sent.
- **`.mbox`**, a mailbox of many messages. Each is a unit of its own, cited as "message 12" as a PDF's page is cited
  as "p. 12", and shown on its own page.

A long message is split into sections, like a text document.

### Attachments

The attachments are listed in the headers and shown under the message on the document screen. Open one and the app
unpacks it from the email, byte for byte, as a document of its own: fingerprinted, listed on the Files tab under the
email, described as "Attachment, unpacked from the email", and read like any other document (a PDF, a spreadsheet, a
forwarded email with attachments of its own). The audit log records which email it came from. If its copy is ever
missing, the app takes it from the email again and checks it against the fingerprint it recorded.

The assistant opens attachments the same way, by name. A picture shown inside an HTML email is listed but marked as
shown in the body. An Outlook item attached whole to a .msg (another message, a meeting) is listed but cannot be
unpacked.

### Threads

A reply usually carries the messages before it, quoted under it. The app finds them in the text, and the document
screen shows each as a message of its own, with its sender, date, recipients and subject. It recognizes:

- the header blocks mail programs write above a quoted or forwarded message ("From: … Sent: … To: … Subject: …"), in
  English, Portuguese, Spanish, French, German, Italian, Dutch and the Scandinavian languages;
- the "On 14 March 2023, J. Smith wrote:" line, with the `>` quoting below it, however deep;
- "-----Original Message-----", "---------- Forwarded message ---------" and the like above them.

These earlier messages are **rebuilt from the text** of the email that quotes them: they are what that email says
they were, which the sender could have edited, not the messages themselves. Each says so on its card ("Quoted in the
message above", "Forwarded in the message above"), and only the email's own message says "From the file's headers".
Nothing is rewritten: each message is shown from the email's own text, and a quotation from any of them is checked
against that text like any other.

### Email threads printed to PDF

A thread printed to PDF is a PDF like any other: it opens as its pages. The message view is only for email files.

## Spreadsheets

A workbook (Excel's .xlsx and .xlsm, the older Excel 97–2003 .xls, or OpenDocument's .ods from LibreOffice and
others) is read sheet by sheet, in the order of its tabs. Each sheet is a unit the assistant cites, like a page of a
PDF: "sheet 2". A sheet of more than about 20,000 characters is split into parts of whole rows, each numbered as a
sheet of its own and saying which part it is ("rows 1–850, part 1 of 3").

- **Values as the file stores them.** A number is read without its display format: 4500.1, not $4,500.10. Dates are
  written out as 2023-03-14 (with the time where there is one). Text is as typed, and a cell's line breaks read as
  spaces.
- **Formulas** are listed under each sheet's rows, cell by cell (`C14  =SUM(C2:C13)`), beside the value the file
  last saved for the cell. The app does not calculate anything again. An .xls file keeps its formulas in a compiled
  form the app does not turn back into words, so for an .xls the list says which cells hold a formula but not what it
  is; the value is read as usual.
- **Comments** on cells are listed under the rows too, each with its cell, who wrote it and, where the file records
  it, when (`B2  J. Smith, 2023-04-02 10:15: Paid twice`). Quote a comment like a cell; its cell is recorded with
  the quotation as `Ledger!B2 (comment)`.
- **Nothing kept out of view is lost.** Hidden and very hidden sheets, hidden rows and hidden columns are read like
  the rest, and the line at the top of each sheet names them ("hidden rows 3, 7–9; hidden columns D"). On the
  document screen their row numbers and column letters are hatched.
- **Citing cells.** A quotation is checked word for word against the sheet, like any other. The app then works out
  which cells the quoted words are in and records them with the quotation: `'Bank 2023'!B3`, or `Ledger!B3:D3` for
  words running across cells. The cells are shown wherever the quotation is: on the Findings tab, in the review report,
  in a review table's export. On the document screen the quotation is marked in those cells, and clicking it in the
  panel brings them into view.

[Spreadsheets in chapter 3](03-files.md#spreadsheets) describes the grid a sheet is shown as.

Charts, pictures and formatting (colors, bold) are not read. Neither is an Excel 5.0/95 workbook; the app says so,
and the file is still acquired and fingerprinted. A workbook saved with a password to open asks for it on the
document screen, as a Word document does (see
[Documents saved with a password to open](#documents-saved-with-a-password-to-open)).

## HEIC photographs

HEIC is the format iPhones save photos in by default. Neither the app's screen nor the AI models can show it, so the
first time a HEIC photograph is opened, looked at or read, the app makes a PNG copy of its main picture:

- the copy is a document of its own, listed under the photograph on the Files tab, with its own fingerprint and a
  note of the decoder that made it. In Dropbox or OneDrive it is saved in the app's `_CiteSeal` folder, like the
  app's other copies;
- PNG loses nothing, so the copy has exactly the pixels of the photograph's main picture. The conversion gives the
  same file every time, so a missing copy is made again and checked against its fingerprint;
- the HEIC remains the evidence. The document screen shows the copy and says so; highlights, comments and quotes from
  the text OCR reads in it are recorded against the photograph itself;
- the photograph's own details (camera, time, place) are read from the HEIC, not from the copy, which does not carry
  them.

A HEIC file can hold more than one picture, such as a burst or the depth map of a portrait. Only the main picture is
copied; the audit log records how many the file holds.

## Text read by OCR

OCR runs on your computer; the picture is not sent anywhere for it. It reads printed English. Every scanned page of a
PDF is read by OCR, however long the document. Several pages are read at once (up to four, fewer on a computer with
few processor cores), shared by everything reading at the time. A page takes one to two seconds, so a scan of 1,000
pages takes about half an hour.

Each page is kept as soon as it is read. If the reading stops part way, because the app was closed or a page could not
be read, it goes on from the next page the next time the document is opened, and pages already read are not read
again. Only one page's picture is held at a time for each page being read, so a long scan does not fill the
computer's memory.

Earlier versions of the app read at most the first 300 scanned pages of a PDF; later pages kept the text the file has
of its own, which can be a poor earlier reading (wrong digits in dates and numbers) or nothing. A document read that
way says so under **Text recognition** in the panel beside the page, naming the pages ("Text recognition has not read
pages 301–1116"), and the assistant is told the same pages when it opens or reads the document. Press **Read again
with text recognition** to read every page; for a document split from such a file, read the file again.

A document is read by OCR the first time anyone opens it, you or a helper, or when the app indexes it for search.
While it is read, it is listed at the bottom of the sidebar, under any transcriptions, with how many of its pages are
read and for how long; click it to open the document. It goes from the list once its reading ends, and the text read
is kept, so opening it again is immediate. When two ask for the same document at once, it is read once for both.

### Which pages of a PDF are read by OCR

A page that has a picture on it is read by OCR when any one of these is so:

- **It has little text of its own:** under 200 characters. A short digital stamp on a scan, such as an exhibit number
  or a case number, does not make the page one that already has text.
- **It is a scan with text hidden under the picture.** The picture covers the page, and the text the file holds is an
  invisible layer, put there by someone else's earlier OCR.
- **Its own text looks like a poor reading.** Odd characters, words run together, words with no vowels, letters mixed
  with digits and common scanning mistakes are signs of text that an earlier program read badly.

For the second and third, the app trusts its own reading only when OCR was fairly sure of it (a confidence of 60% or
more). Then OCR's reading becomes the page's text, and the page is marked as read by OCR like any other. When OCR was
less sure, the file's own text stays as the page's text.

The file's own text is not thrown away. When OCR's reading takes the place of it, the app keeps the file's own text
aside with the reason it was set aside, and writes it under that page in the document's plain-text version (see
[chapter 3](03-files.md#text-versions-of-documents-read-by-ocr)), after a line such as:

```
--- page 3: the file's own text, set aside (the page is a scan with a hidden text layer) ---
```

A page with a picture that has text of its own, and none of these signs, keeps that text.

### What OCR reads, and how it is written

OCR can misread characters, most often digits and names, so:

- pages read by OCR are marked for the assistant, and it is told to look at the picture before relying on a name,
  date or amount;
- a finding that quotes OCR text carries a **read by OCR** label. Check it against the original before confirming;
- the OCR result is saved as a plain-text version of the document, listed under the original on the Files tab
  (see [chapter 3](03-files.md#text-versions-of-documents-read-by-ocr)).

On a page read by OCR, what sits at the top and bottom of the page, and any stamp or sticker, is written after the
page's own words, one to a line, so it does not run into the sentences:

```
[header] SMITH V. JONES
[footer] Page 3 of 12
[stamp: "STATE'S EXHIBIT 302"]
```

A header or footer is a line that repeats near the top or bottom of most pages, so a document needs at least three
pages for the app to tell one. A quote is checked without these lines, and a quote that runs across a line that ends
in a hyphen is still found, whether the word is joined, hyphenated or spaced.

The words are laid over the page in the order you read it, so a selection can begin in a header and run on into the
body, or run from the body into a footer or a stamp, though the page's text writes those lines after the body. Such a
quote is found, as long as each part is where the selection would have passed through: it ends a header (or the
body), and the part after it begins the body (or the footer or stamp), with any whole lines between. The same words in
another order, or beginning partway into a header, are not on the page that way and are refused.

Where a page sets short lines across from each other, as in the caption of a court filing (the parties down the left,
the court and the cause number down the right), the lines are written row by row, as you read them, with three spaces
between the two sides:

```
STATE OF INDIANA ~~)   IN THE CARROLL CIRCUIT COURT
}SS:
COUNTY OF ALLEN ~~)   CAUSE NO.: 02D08-2210-MR-1
```

This is done only where the lines on one side stand alone, each across from a line of the other, and are short. Two
columns of running text, two blocks that each run down the page (an address beside an address), a table and a list are
left as they were read. A page where this is not clear is written exactly as before.

On a court transcript page with line numbers down the left margin, each number is kept at the start of the line it
numbers (` 12  Q. Where were you that night?`), so the assistant can cite page and line. A quote that runs across two
lines is still found, without the line number between them.

When OCR was unsure of a page, the assistant is told the text is unreliable, usually because of handwriting, a poor
scan or a picture with little writing in it. The document panel counts those pages (see
[below](#when-ocr-was-unsure-of-a-page)).

### Tables on a scanned page

A table on a page read by OCR is found from where its words sit. The app gathers the words of the page, sets the ones
at the same height in a row, and cuts the rows into columns where a strip of the page stays clear down the table. A
block of three or more rows that line up in two or more columns is written in place as a table, in Markdown, with its
first row as the heading:

```
| YEAR | APPROVED | DENIED | PENDING |
| --- | --- | --- | --- |
| 2020 | 30 | 5 |  |
| 2024 | 4 | 9 | 3 |
```

Each cell holds the words OCR read for it, joined by spaces and never moved from one cell to another, so a star or a
parenthesis in a cell (`**15,16,18`, `16,(17),18`) stays where it was read. A cell with nothing in it is left empty. A
heading set over two or three lines is joined into one cell, and a second line in a cell (a date over its time) is kept
in that cell. Specks of the ruling that OCR read as dots, colons and dashes, and a bar stuck to the edge of a word, are
left out. The page's other text is written as before, and a page with no table reads exactly as it did.

A group of words OCR was mostly unsure of is not made into a table. A figure, a screenshot or a chart's labels, read
as noise, fall into rows and columns as easily as a table does, and a grid of that would only look sure of itself. When
the median confidence of the words in what would be the table is under 60 percent, the lines stay lines of the page.

A quote that runs across the cells of a row is found: the bars between cells and the row of dashes under the heading
are not counted. The assistant is told that a page has tables, that a cell is quoted as it stands, and that a cell may
be in the wrong column on a poor scan, so it looks at the picture when a figure matters.

![A scanned page with two tables, and the same tables as grids in the panel, each with Copy as CSV and Save as Excel](../screens/page-tables.png)

On the document screen, a page that has tables adds **Table on this page** (or **Tables on this page**) to the panel
beside the page, under **Text recognition**. Each table is shown as a small grid, headed **Table 1 of 2** when the page
has more than one, which scrolls sideways inside the panel when it is wide; its column headings wrap so that fewer
columns run out of view. Each has two buttons, which say **Copying…** or **Saving…** while they work:

- **Copy as CSV** puts the table on the clipboard as comma-separated values, ready to paste into a spreadsheet.
- **Save as Excel** asks where to save an Excel workbook (.xlsx) with the table on one sheet. Every cell is kept as the
  text that was read, so a number with leading zeros keeps them. The save is recorded in the audit log with the
  file's fingerprint. Viewers can copy and save too: neither changes the document.

The panel says once that the grid was worked out from where the words sit on the page. Check it against the page before
relying on a cell. A page with no tables shows nothing of this.

#### When a table is not a table

Where the finder has taken something for a table that is not one (a letterhead, a log of records, a label and its
value on several lines), say so. Under each table is **Not a table**, an ordinary button with no question to answer,
because it can be undone. The grid goes from the panel, and the panel says, for that page, **1 table found on this
page was dismissed as not a table.** (**2 tables found on this page were dismissed as not tables.** when there are
more, each listed by its number of rows and columns and its heading, so one can be chosen) with **Show it as a table
again** for each. Focus moves to **Show it as a table again**, so the keyboard can undo it at once. **Copy as CSV** and
**Save as Excel** are not offered for a table that was dismissed. Owners and reviewers can dismiss and show again;
viewers see what was decided and can still copy and save the tables that remain.

What a dismissal does, for everyone on the project, as soon as it is made:

- **The page reads as plain lines where the table was.** They are exactly the lines the page would have had if the
  finder had not found that table; the page's other tables, headers, footers and stamps are as they were. This is so in
  the text you read, in search, in what the assistant reads (it is told that a person dismissed a table, and its list of
  pages with tables no longer counts it), in the cite check, and when a quote or a highlight is checked against the page.
  Nothing is read again by text recognition: the words kept when the document was read are laid out again.
- **The words are the same and so is their order, except where a cell ran over more than one line.** A table is written
  row by row, so a cell whose words are on two lines of the page is written whole; as plain lines those words come in
  the order they sit on the page, line by line across the page. Marks the finder left out of the table (the bars and
  rules of ruled lines) appear in the lines. The panel says so.
- **A quote that was made before still checks, and so does one made after.** A highlight or finding that quoted the
  Markdown row of the table with its bars (`| 2024 | 4 | 9 | 3 |`) is still found, and so are the same words as plain
  text; the table as it was written is kept with the decision for that. Words that are not on the page are refused as
  before.
- **The plain-text version is not rewritten.** It is evidence written when the document was read, a file with its own
  fingerprint, and stays as it was, with the table in it; it is the reading as the recognizer made it. The document's
  text as shown differs from it only in how those lines are laid out. A text version shown beside the document is the
  version, not the changed text.
- **A part follows its file.** One decision is kept against the file: dismissing on page 171 of a volume reads page 171
  as lines in the part that holds it, and the other way round, and either can show it again.
- **Reading again keeps it.** When the document is read again, the same table found in the same place is still taken
  for not a table, even if the finder draws its box a little differently. A table found somewhere else, or one that is
  no longer found, is not affected. A dismissal belongs to the document by its fingerprint, so a changed version of the
  file starts with every table found.
- **A team has it too.** It is shared like a highlight, is recorded in the audit log ("Rey Rodrigues said the table
  found on page 4 of “DNA report.pdf” is not a table." and, when shown again, "Rey Rodrigues showed the table
  dismissed on page 4 of “DNA report.pdf” as a table again."), and a teammate's computer applies it to its own reading
  of the same document.
- **If the words the page was read from are not kept here** (the document's working copy was let go, so its reading went
  with it), the table cannot be shown as lines yet: dismissing says so and asks you to read the document again first.
  A decision that reaches a computer in that state waits, and the panel says so; it is applied when the document is
  read next. Court transcript pages, where the line numbers down the
margin would pass for a column, are not searched for tables.

What is not handled, because position alone cannot tell:

- A heading over two columns goes into one of them.
- Two tables side by side on a page read as one, and a short list of two columns of labels and values (a caption beside
  its signature block, say) can pass as a table if it has three or more rows.
- Columns set closer together than about two characters, or a table of fewer than three rows, are not found. Nor is a
  table whose rows stand more than two lines of space apart, or one whose heading stands that far above its first row:
  those read as separate lines.
- A form, a letterhead or a log of records laid out in a few short rows and columns (a header with a name at each end,
  two transfers in a custody log) can pass as a table if it has three or more rows.
- A page of mostly empty cells is not taken for a table.
- A table the recognizer read badly, for instance with a column read down the page before the next, can come out with
  a cell in the wrong column or a row split in two. The words are the recognizer's, so a misread digit stays misread.

A document read by OCR before this version is read again the first time it is opened ([Reading again](#reading-again)),
and its tables are found then.

### Reading again

The app reads scans a little differently than it once did. A document read by OCR in an earlier version is read again
the first time it is opened afterward, which can take as long as the first reading did. The recognizer's name, as the
text version states it, ends with the version of how a page's words are put together ("page layout 2" since captions are
written by row and a figure is no longer made into a table), so a change there is a new reading on record.

A document read again this way gets a second plain-text version. It is listed beside the first, which stays on record
and reads as the words it held, so a finding that quoted it is still checked against those words. Reading it again
after that, with the same settings, adds no further version.

A highlight or a quote on a word that is now read differently is checked against the page's words as they are now;
see [chapter 15](15-limits-and-troubleshooting.md#troubleshooting).

To make the app read a document again, open a PDF, picture or HEIC photograph and press **Read again with text
recognition** under **Text recognition** in the panel beside the page. The text, words and tables kept for it are thrown away
and read again, listed at the bottom of the sidebar while it is read. The page then shows the new words, and the
reading is recorded in the audit log as the document opened to read it again. A copy the app made, such as a text
version, cannot be read again; read its original. Viewers cannot read again ([roles](10-teams.md#roles)).

### When OCR was unsure of a page

When OCR read a page with little confidence (under 60%), the panel beside the page says so, for example "Text
recognition was unsure of 3 pages (pages 4, 9, 12). The words it read there may be wrong." Each page number goes to
that page, and with more than six pages, **Next unsure page** goes to the next one. Beside it is **Have a model
read this document**. It opens the same dialog as **Transcribe…**, with **From page pictures** already chosen, so only
models that can read pictures are offered (see [Formatted transcripts](#formatted-transcripts)). Nothing is sent until
you press the dialog's button, and it names where the pictures go first. Each page sent is logged as ever.

![The panel beside a long scan: the pages text recognition was unsure of, as links, with Next unsure page and Have a model read this document](../screens/text-recognition.png)

## Formatted transcripts

OCR gives plain text and loses most of the layout: a form loses which answer goes with which question, and a table the
app does not find (see [Tables on a scanned page](#tables-on-a-scanned-page)) becomes a run of words. Where that matters for a scan or photograph, make a transcript in one of two ways:

- **From the document:** open a PDF or picture and press **Transcribe…** beside File details (it is also on the
  file's row on the Files tab), then choose how:
  - **From the scanned text:** works with any model. Only the words read on this computer are sent, with where each line
    sits on the page; no picture leaves the computer. The words that come back are compared with the scanned text,
    and any word added, dropped or changed is listed on that page as **[Check: …]**. The model is asked to answer
    without thinking first, so this takes about a second a page. A word the scan reading got wrong stays wrong.
  - **From page pictures:** best for handwriting and faded pages. Only models that can read pictures are offered:
    models known to read pictures are listed under **Can read pictures**, and those not checked yet under **Not
    checked yet**. A model that turns out not to read pictures is left out after that.

  The dialog says whether the model is private or public before anything is sent. Viewers cannot make transcripts
  ([roles](10-teams.md#roles)).

  With Claude, OpenAI, Qwen or Moonshot (Kimi), the dialog also asks when:
  - **Now:** you wait while it works, at the usual price.
  - **Within 24 hours:** every page is sent at once as a batch, which those providers charge less for: about half
    price (Moonshot: about 40% less). You can close the dialog and keep working. The batch is listed under **Sent as
    a batch** on the Files tab, with how many pages are answered. The app checks every few minutes, and also when it
    starts again after being closed; **Check now** asks straight away. When the answers are in, the transcript is
    saved under the original as usual. **Cancel** stops a waiting batch and saves nothing.

    A batch is not covered by zero data retention. The provider holds the pages until the answers are collected, and
    the app then deletes them there; Anthropic says it keeps batch requests and results for up to 29 days. So the
    choice is not offered for a model set to zero-retention hosts only. Each page is logged when the batch is sent,
    and each answer when it comes back, with the batch's id.
- **In a session:** ask the assistant, for example "Transcribe the invoice scan, keeping its table." It uses the
  session's model and works from page pictures. It can also decide to make one itself.

From page pictures, the model looks at each page and writes it out in the layout of the original: headings,
paragraphs, numbered lists, tables, bold and italic text, form fields and tick boxes. What is not text is described
in brackets, such as [logo: Acme Ltd] or [handwritten: …], and words it cannot read are marked [illegible] rather
than guessed. A stamp, seal, sticker, handwritten note, signature or margin note that sits on top of the text, or
apart from it, is written as a thing of its own, with where it sits on the page, and is **drawn in place over the
page**: a stamp outlined in red and a little crooked, a seal in blue, a sticker in yellow, handwriting in a script
face, a signature as a labeled mark, a margin note in a dashed box. Each carries its kind in small capitals above its
words. The place the model gave is where the thing starts and the least room it takes: it grows as wide as its longest
line needs, so the words of a stamp do not wrap because the model judged the box narrow, and the lines the model wrote
inside it stay lines (RECEIVED over MAR 30 2006, as stamped). A thing that would run past the right edge of the page
moves left to stay on it, and its words wrap only if even the whole width of the page is not enough. The text under it is written whole, as if it were lifted off, and shows through; nothing is covered by a solid
block. Where the model gave no usable place, the thing is printed as a small labeled box in the text where it occurs,
such as **Stamp: RECEIVED MAR 30 2006**. Only these things are drawn: any other markup a model writes (a link, a
picture, a script) is printed as the words it was, and nothing is fetched or run. Where a model keeps to the older
brackets, those print as they are written. The words of a stamp, seal or note are part of the page's text: they can
be searched, selected, highlighted and quoted like any other words of that page.

- **Lines that are separate on the page stay separate where they carry meaning.** The model is asked to write a
  sentence that the page only wraps at its edge on one line, and to write an address, a letterhead, a signature block,
  a poem or a form one line under the other. In a transcript made from now on, a line the model wrote that is 60
  characters or fewer and is followed by another line of the same paragraph ends there, so a letterhead prints as the
  lines it was ("Wisconsin Department of Justice", then "Division of Law Enforcement Services", then the address)
  instead of one run-on paragraph. A longer line is joined to the next, as it always was, so a paragraph the model
  wrapped at the width of a line still prints as a paragraph. A transcript already made is a PDF and does not change;
  neither does a frozen copy.
- **Each page picture is sent to the model**, one call per page (four pages at a time, retried if the provider asks
  to slow down), and logged like every other model call. The audit log shows the model's address for that document,
  marked "+ picture".
- There is no page limit; a long document just takes longer. A PDF page with no picture on it keeps the text taken
  from the file.
- A page the model could not transcribe keeps its earlier OCR text, and the transcript says so on that page.
- **Page n of the transcript is page n of the original.** Each page of the original is printed on exactly one page of
  the transcript, with a small "page n of the original" line above it. A page that would run over is printed in
  smaller type until it fits, no smaller than about 65% of the usual size (body text about 6.8 point, table text
  about 6.3), so a dense table stays on its page and can still be read. A page that still does not fit at that size
  runs onto more than one sheet, says so in a line at its top, and is listed on the last page; the pages after it
  are then further on in the transcript than their numbers, and scrolling beside the original follows the lines
  instead (see [chapter 3](03-files.md#a-document-beside-its-transcription)). A page of a PDF that is wider than it
  is tall is printed in landscape; a picture is always printed upright.
- **The last page is about the transcript, not the document.** After the pages of the original comes a page headed
  **About this transcript**: what it was made from (the original's SHA-256), which model wrote it and when, whether it
  was made from pictures or from the scanned words, the warning that a model wrote it, and a note for any page that
  was not transcribed, was cut off at the model's limit or runs over. A transcript of eight pages thus has nine, and
  its ninth is not a page of the original: a quote from it checks against that page like any other, but it matches
  nothing in the original. Every page, that one included, has the transcript's signature in its footer: the
  transcript's name, the first sixteen characters of the original's SHA-256, and "page x of y". Transcripts made
  before this change keep their account at the top of page 1 and open and line up as they always did.
- The transcript is saved as one PDF listed under the original, named after it and ending `.transcribed.pdf`, and it
  opens when it is done (see [chapter 3](03-files.md#formatted-transcripts-written-by-a-model)). If one already
  exists, the assistant reads that one; ask it for a new one, or press **Transcribe…** again, to make another. Each
  is kept.

## Pictures

The assistant can report a photograph's camera, capture time, editing software and GPS position, or that this
information has been removed. It can also look at the picture. Looking **sends the picture to the model**.

What it says about a picture is its own observation. It is told not to identify people by their face, and not to
state that a picture or signature is genuine or altered; it reports what it sees as something to corroborate.

## Video

![A sheet of frames from a screen recording](../screens/video-overview-sheet.jpg)

- **Looking through a video** shows the model one sheet of frames spread across the video or a part of it.
- **Looking at a moment** shows one frame at full size.
- **On-screen writing** in a screen recording or a filmed document is read, searchable and citable. A finding shows
  the frame and its time, for example "frame 5 at 0:04".

Limits to keep in mind:

- at most 40 frames are sampled for text, however long the video;
- what happens between frames is not seen;
- what is said is not read until you make a speech transcript (see below).

Videos are unpacked and played on your computer. MP4, MOV and WebM files in the common encodings work; some encodings
(HEVC on some computers) do not, and the assistant will say so. AVI files are not supported.

**Reviewing a video yourself.** Separately from the assistant, you can play a video in the app, capture frames with
their time, and write comments and notes on them. See [chapter 3](03-files.md#reviewing-a-video).

## Speech in recordings and video

The app can write out what is said in a sound recording or a video's soundtrack. The result is a speech transcript:
a text document with one line for each stretch of speech and the time it was said, for example
`[0:42 - 0:51] We agreed to delay the shipment.`

- **From the recording:** open the recording or video, or find it on the Files tab, and press **Transcribe
  speech…**. A sound recording also gets a player on its document screen, so you can listen to it. Once a recording
  has a transcript, its document screen shows the transcript under the player, following along as it plays; a video
  shows it as subtitles (see [chapter 3](03-files.md#a-recording-with-its-transcript)).
- **In a session:** ask the assistant, for example "Write out what is said in the interview recording." It asks
  where to do it (on this computer, or with a provider you have connected), then does it, first downloading the
  speech model if this computer does not have it yet. It asks once per session and uses your answer for the other
  recordings until you choose again. If the speech model is already here and no provider that can write out speech is
  connected, it does not ask. The choice is yours alone: the app reads it from your answer, and refuses to write out
  speech anywhere you did not pick, even if the assistant asks it to.

Choose the **language spoken** before you start. The recognizer writes in that language; it does not translate, and
a recording in two languages comes out poorly in one of them. Viewers cannot make speech transcripts
([roles](10-teams.md#roles)).

**It runs on your computer, unless you choose a provider.** Done on this computer, the recording is not sent to any
model or provider. The work is done by Whisper base, a speech model published by OpenAI, running inside the app with
no network access.

**Or with a provider.** If you have connected **Groq**, **DeepInfra** or **OpenRouter** as a provider
([chapter 13](13-ai-models.md)), the dialog has a **Where it is done** choice. Pick one of them and the speech is
written out by that provider with Whisper large v3 turbo, a larger model than the one on your computer:
faster, and usually more accurate.

- The app still unpacks the recording on your computer and skips the quiet stretches. Only the pieces with sound in
  them are sent, each up to half a minute long, using that connection's access key.
- Each piece is sent as FLAC, which compresses the sound without losing any of it: the provider receives exactly what
  the app decoded.
- The dialog shows a warning before you start, and the provider's data policy for that connection applies. The audit
  log lists every piece sent, with its times and fingerprint.
- Nothing needs downloading for this. The transcript names the provider that made it.
- The dialog remembers your choice for next time. The assistant does not use this remembered choice: in a
  session it asks you, as described above.

**The speech model is downloaded once.** It does not come with the app. The first time you make a speech transcript
on this computer, the dialog says so and the button reads **Download and transcribe** (or, when you ask the
assistant, it tells you it will download it). The app then fetches about 132 MB from
`huggingface.co/onnx-community/whisper-base`, checks every file against the fingerprint the app expects, and records
the download in the audit log. Nothing about you or your documents is sent, but that site learns that your computer
asked. After that no connection is needed. On a computer with no internet connection, the dialog lists the files to
fetch elsewhere and the folder to put them in; they are checked the same way before they are used.

**Following it.** While it works, the dialog says what it is doing (downloading the model, unpacking the sound,
starting the recognizer, writing out, saving). It shows the recording as a strip of its loudness: what has been
written out, what is still to come and the quiet stretches it skips, with a marker where it has got to. Once it has
heard enough to measure its speed, it gives the time left, and the latest lines appear as they are written.

You do not have to wait. Press **Keep working** (or close the dialog) and the transcription goes on, listed at the
bottom of the sidebar with how far it has got. Click it there to see the full progress again or to stop it. When it
is done the sidebar says so, with a notification if the app is in the background; **Open transcript** opens it, and
the cross puts it away. A transcription the assistant asked for in a session is listed the same way. Downloading the
model can be stopped too.

What to keep in mind:

- **It can mishear.** Names, numbers, quiet speech and people talking over each other are where it goes wrong most.
  Over noise or music it can write words nobody said.
- **It does not say who is speaking.** Every line is just what was said and when.
- **Times are approximate**, usually within a second or two.
- **Long pauses are skipped.** A stretch of two seconds or more with no sound above a whisper is not given to the
  recognizer, and the transcript says how much was skipped.
- **Speed and size.** On a recent laptop, expect roughly a minute of work for every ten minutes of speech. The whole
  recording is unpacked in memory first, so a recording of several hours may not fit; split it if it fails. Press
  **Stop** to give up part way; nothing is saved.
- The transcript is saved under the original, named after it and ending `.speech.txt`
  (see [chapter 3](03-files.md#speech-transcripts)). Made from the recording's document screen, it appears beside the
  player when it is done; made from the Files tab, it opens as a document. The assistant reads the one that exists;
  ask it for a new one, or press **Transcribe speech…** again, to make another, for example in a different language.
  Each is kept.

The recording is the evidence. Listen to the moment before confirming a finding that quotes a speech transcript.

## Handwriting

No handwriting recognizer is built in, because those that can run on this computer invent plausible text. The
assistant reads handwriting by looking at the picture, with a model that accepts pictures. It is told to mark words
it cannot make out as [illegible] and to say that a person should check its reading. What it reads this way in a
session cannot be quoted in a finding. A [formatted transcript](#formatted-transcripts) of the page can, as the
model's reading of it; check it against the original.

## Metadata is a lead, not proof

Metadata is the details stored inside a file: authors, dates, software names and GPS positions. They can be edited
or stripped. The assistant is told to present them as indications and to say what would settle the question, such
as the original file or the sender's records.
