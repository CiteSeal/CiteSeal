# 14. Documents, pictures, video and sound

Every file the assistant opens, whatever its type, is acquired (read from its source and recorded) and given a
fingerprint. What differs is how much of it the assistant can read.

| Kind of file | How it is read | Can be quoted in a finding |
|---|---|---|
| PDF with text, Word (.docx and .doc, see [below](#word-documents)), and any plain-text file: text, CSV, HTML, source code, scripts, logs | The text is taken from the file. A page that is a scan, or whose text is a poor reading, is read by OCR instead (see [below](#text-read-by-ocr)). | Yes |
| Email: a message (.eml, Outlook .msg) or a mailbox (.mbox, or an Outlook data file: .pst, .ost) | Each message's headers and body; its attachments open as documents of their own (see [below](#email)). | Yes |
| PowerPoint presentation (.pptx, .pptm, .ppt, and slide shows: .ppsx, .pps) | Each slide's text, a slide to a unit, in the order of the slide show, with its speaker notes and, in a .pptx, its comments (see [below](#powerpoint-presentations)). | Yes, with the slide |
| WhatsApp chat export (a .txt file, on its own or in a ZIP) | Each message with its date, time and sender; the files it names open when the project has them (see [below](#whatsapp-chat-exports)). | Yes |
| ZIP archive (.zip) | The list of the files in it; each file is unpacked as a document of its own and read as what it is (see [below](#zip-archives)). | The list, yes; each file, as a document of its own |
| Spreadsheet: Excel (.xlsx, .xlsm, .xls) or OpenDocument (.ods) | Each sheet's cells, row by row, with its formulas, comments and what it keeps hidden; an .xls also its hyperlinks, data validation, text boxes, headers and footers, charts, defined names, links and macros (see [below](#spreadsheets)). | Yes, with the sheet and cells |
| Scanned PDF, photograph or screenshot of a document (PNG, JPEG, WebP, BMP, GIF, HEIC) | Read by text recognition (OCR) on this computer: the app reads the printed text in the picture or scan. | Yes, labeled "read by OCR" |
| Photograph of something else | The details stored inside the file (such as its author, dates and the software that made it), and the model can look at it. | No (see [below](#pictures)) |
| Video (MP4, MOV, WebM) | Up to 40 frames spread across the video, no closer than a second apart, with on-screen writing read by OCR; the model can look at frames. What is said is read once you make a speech transcript. | On-screen writing, labeled with frame and time; speech, from its transcript |
| Sound recording (MP3, WAV, M4A, AAC, OGG, Opus, FLAC) | Not read until you make a speech transcript: the app writes out what is said, on this computer. You can play it in the app. | Yes, from the speech transcript, with the time |
| Handwriting | OCR is unreliable, and so is a handwritten number on a sticker; the model looks at the picture and reads it itself. | Only from a formatted transcript (see [below](#handwriting)) |
| Anything else (OpenDocument text and presentations, other kinds of archive such as .rar and .7z) | Acquired and fingerprinted; the stored details where available. | No |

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

Formatting, pictures and embedded objects are not read. Neither is a Word 6.0/95 file; the app says so, and the file is
still acquired and fingerprinted. A `.doc` that is really a web page or plain text, as some programs save one, is read
as text.

A `.docx` read by an earlier version of the app lacks its notes, headers and comments, leaves out deleted and moved-away
text without saying so, and runs hidden text in with the rest. It is read again the next time it is opened or an
automated check runs. An ordinary document keeps its section numbers. One with line breaks within paragraphs has those
lines kept apart when it is read again, so a section may start a few words earlier or later than it did.


A Word document saved with a password to open asks for its password on the document screen (see [Documents saved with
a password to open](#documents-saved-with-a-password-to-open)).

## PowerPoint presentations

A PowerPoint presentation is read slide by slide: each slide's words, then its speaker notes and, in a `.pptx`, its
comments. The app reads a `.pptx` (PowerPoint 2007 and later, and a `.pptm` or a slide show saved as `.ppsx`) and a
`.ppt` (PowerPoint 97 to 2003, or a `.pps`). Each slide is a unit, in the order the slides are shown, whatever order the
file keeps them in. A citation, a highlight or a search hit says which slide ("slide 4"), and the document screen shows
each slide's words as a card labeled with its number.

- **The words on the slide**, shape by shape: the title first, as PowerPoint puts it, then the other text, a paragraph
  to a line. A table reads as its rows, its cells separated by tabs. In a `.pptx`, a picture is given by its
  description where it has one (`[Picture: Chart of quarterly revenue]`), and the slide number is left out.
- **A slide hidden from the slide show** says so on its first line, in a `.pptx`.
- **Speaker notes** follow, under `--- Speaker notes ---`.
- **Comments** come last in a `.pptx`, under `--- Comments ---`, each with its author and when it was made, replies
  after the comment they answer: `Dana Reyes, 2023-03-14 09:30: Check the 12% against the ledger`.

The slides' look, their pictures themselves, charts, diagrams (SmartArt) and embedded objects are not read, and neither
are a `.ppt`'s comments. A PowerPoint 95 file or older is not read; the app says so, and the file is still acquired and
fingerprinted.

A `.pptx` saved with a password to open asks for its password like a Word document (see [Documents saved with a password
to open](#documents-saved-with-a-password-to-open)). A `.ppt` saved with one cannot be read: the app does not open
encrypted PowerPoint 97–2003 files, and says to save the presentation as `.pptx` in PowerPoint. The file is still
acquired and fingerprinted.

A presentation that an earlier version of the app passed over is read the next time it is searched, opened or an
automated check runs.

## Email

An email is read as its headers (From, To, Cc, Bcc, Date, Subject, and a list of its attachments) and then its body:

- **`.eml`**, a message as mail programs save it. Its text is taken from the plain-text part, or, when there is only
  HTML, as a reader of the HTML sees it. Names and subjects in other alphabets and character sets read as written.
- **`.msg`**, a message saved from Outlook. Where Outlook kept the headers the message arrived with, the addresses
  and the Date are read from them, as sent.
- **`.mbox`**, a mailbox of many messages. Each is a unit of its own, cited as "message 12" as a PDF's page is cited
  as "p. 12", and shown on its own page.
- **`.pst` and `.ost`**, Outlook data files: a mailbox like an .mbox, read as described
  [below](#outlook-data-files-pst-and-ost).

A long message is split into sections, like a text document.

### Outlook data files (.pst and .ost)

An Outlook data file (`.pst`, or the offline `.ost`) holds a whole mailbox. The app reads it as one document: each item
in it is a message of its own, cited as "message 12" and shown on its own page, as in an .mbox. Mail is read, and so are
appointments, contacts, tasks, notes and journal entries, each with the folder it is in and a list of its attachments.

The file can be up to 50 GB. A file over 200 MB is copied into the app a piece at a time and read from that copy on this
computer, never all at once, so the app needs that much free space where it keeps its copies, and 512 MB more (see
[chapter 15](15-limits-and-troubleshooting.md#troubleshooting)). Reading a large file takes a while: meanwhile it is
listed at the bottom of the sidebar, with how many of its messages are read. If the app is closed while it reads, the
reading starts again from the beginning the next time the file is opened.

Each message is written as its headers (From, To, Cc, Bcc, Date, Subject), then **Folder:**, the folder it is in
(`Inbox/Projects`), and its attachments, and then its body. The addresses and the Date are read from the headers the
message arrived with where Outlook kept them. The body is the message's plain text; where it has only HTML, its text
as a reader of the HTML sees it; where it has only rich text (RTF), its words.

- **The order** is the file's own and is always the same for the same file: the folders from the top down, each
  folder's own items first and then its subfolders, in the order Outlook lists them; in each folder, its items in the
  order the folder lists them. So message 12 of a file is always the same message.
- **Every kind of item** is read: mail, and also appointments, contacts, tasks, notes and journal entries. An item
  that is not mail says so in its first line (`Item: Appointment`) and has its own lines in place of a sender and
  recipients: when an appointment starts and ends, where, and who attends; a contact's addresses, company and phone
  numbers; when a task is due. Search folders are not read: what they show is in other folders, which are.
- **Attachments** are listed as the file is read, and only the one you open is taken from the file, byte for byte, as
  with any email. A picture that Outlook gives a content id is taken to be shown in the body; anything else, a PDF or
  a meeting invitation included, is an attachment. A message attached whole to a message is listed but cannot be
  unpacked, as with a .msg.
- **Limits.** One Outlook data file is read up to 50,000 messages, up to 20,000 characters of any one message's body,
  and up to 50 million characters of text in all. The app says what it leaves out: a message cut short ends with
  a line saying how many more characters it has, and when reading stops early, a last page headed **About this
  mailbox (written by the app, not part of the file)** says after which message it stopped and why. To read the rest,
  export the later folders in Outlook to a smaller data file and add that.
- **What the last page also says.** An offline data file (.ost) lists every item of the mailbox but holds only those
  it has downloaded; the last page counts the items listed but not held, any item that could not be read, and any
  folder whose subfolders could not be listed.
- **A long mailbox on the document screen** is shown 200 messages at a time, with **Previous 200** and **Next 200**
  above and below. Going to a highlight, a finding or a search result in another stretch brings that stretch up.

The app reads files from Outlook 97 to 2002 (ANSI) and from Outlook 2003 and later (Unicode), including the offline
files Outlook 2013 and later write. It reads a file saved with Outlook's usual "compressible" encryption or with none. A
password set in Outlook does not encrypt what is in the file, so the app reads such a file without asking for the
password. It cannot read a file saved with Outlook's "high" encryption, or one that is damaged; it says which (see
[chapter 15](15-limits-and-troubleshooting.md#troubleshooting)).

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

## WhatsApp chat exports

A WhatsApp chat export is the text file that WhatsApp's **Export chat** writes. The app reads it as a chat: each message
with the date and time it was sent, as written, and who sent it. The document screen shows each message under its
sender, and a file a message names opens when the project has it. For a picture of a conversation rather than its
export, see [Screenshots of text messages](#screenshots-of-text-messages).

On an iPhone the file is `_chat.txt`, inside a ZIP archive named like "WhatsApp Chat - Ana Diaz.zip", with the photos
and other files beside it when the chat is exported with media. On Android it is a file named like "WhatsApp Chat with
Ana Diaz.txt", with the media sent alongside.

The app knows such a file by its lines, whatever it is named. A `.txt` file, on its own or unpacked from a ZIP archive,
is read as a chat when all of these are so:

- its first line is a message line;
- it holds at least three message lines, all written in one form, at least one of them sent by someone;
- nine in ten or more of its lines that start with a date are such message lines;
- its dates agree on which way round they are written (see below).

Any other text file is read as text.

**What is read.** Each message: the date and time it was sent, as written, who sent it, and what they said. A line
that does not start with a date goes on with the message before, so a message of several lines is one message. Both
forms are read:

- iPhone: `[14/03/2023, 09:30:12] Ana Diaz: Did you sign the lease?`
- Android: `14/03/2023, 09:30 - Ana Diaz: Did you sign the lease?`

Dates may be written with slashes, dots or dashes, with a two- or four-digit year, or year first; times with or
without seconds, on a 24-hour clock or with AM and PM (also written am, a.m. or a. m.). The invisible marks WhatsApp
puts around names and files are kept in the text and passed over in reading it. The lines WhatsApp writes itself
("Messages and calls are end-to-end encrypted…", "Ana Diaz created group…", "You changed the subject…") are kept as
system lines, sent by no one; an iPhone writes them under the chat's own name, which is not taken for a sender.

**The text is the file's.** Nothing is rewritten or reordered: quotes are checked word for word against the file's own
text, the date and the name included when you quote them. The chat is split into sections like any text document, of
about 3,000 characters, but always between two messages. A message longer than a section is a
section of its own. Search finds a chat's words and opens the chat at the section they are in.

**On the document screen** a bar above the chat says how many messages it has, who wrote in it, the dates of the first
and last, and how the order of its dates was told. Each message shows its sender's name in a color of their own, and
its date and time as written beside what was said. A sender's messages one after another are kept together under
their initials, each day is named where it starts, and WhatsApp's own lines are set apart in gray. The export does not
say whose phone it came from, so no one is shown on the other side as "me": everyone is told apart by name and color.
A long chat is shown 20 sections at a time, with **Previous 20** and **Next 20**; a search hit, a highlight or a
finding in another stretch brings that stretch up. You select and highlight a message's words as in any text document.

![A WhatsApp chat on the document screen: a bar with the number of messages, who wrote and how the dates were read, then each message under its sender's name with its date and time as written, a line written by WhatsApp in gray, a file a message sent, and a deleted message](../screens/whatsapp-chat.png)

**Attachments.** A message that sent a file names it: `<attached: 00000012-PHOTO-2023-03-12-09-30-12.jpg>` from an
iPhone, `IMG-20230312-WA0003.jpg (file attached)` from Android. The name is set apart, with **Open** beside it when the
project has the file: a file of that name in the same ZIP archive as the chat, or in the same folder as the chat's file
(one the project has opened, or one listed on the Files tab). It opens as a document of its own, read as what it is. A
file that is not there is shown by name only. A chat exported without media says "<Media omitted>" or "image
omitted" instead; a deleted message says "This message was deleted"; an edited one ends with "<This message was
edited>". Each is shown as written.

**What is not read.** The export holds only what WhatsApp writes in it. It does not say who owned the phone, and it
leaves out the message a reply quoted, reactions, and anything said in a call. Names are those the exporting phone had
saved, or phone numbers. The files a chat sent are read as documents of their own, not as part of the chat. Exports of
other chat apps (Slack, Teams and others) are read as plain text.

Three more limits come from how the export is written:

- A chat whose times use words for AM and PM other than English's (am, a.m., a. m.) reads as plain text.
- Two people saved under the same name are one sender to the app.
- A phone number counts as the same person only when it is written with its country code both times, or without it
  both times.

**Which way round the dates are.** A phone writes dates in its own order: 14/03/2023 is day first, 3/14/23 month
first. The app decides the order once, for the whole chat, from the chat itself: a date whose first number is over 12
is day first, one whose second number is over 12 is month first, and if neither occurs, the order in which the dates
only run forward is taken. A file with some dates that can only be day first and others that can only be month first
is not read as a chat. When nothing in the chat tells, the order is not guessed, as for an email (see
[chapter 8](08-people.md#who-wrote-to-whom)): each day is shown as written ("01/02/2023 (day or month first: not told by
the file)"), the bar says the order could not be told, the assistant is told not to read the dates either way, and
on the People tab the chat's messages are listed with their dates as written and are not placed in time.

A chat the project read as plain text before December 6, 2026 is cut at the same places as before wherever no
message ran across a cut, so the section numbers its highlights and quotes give still point at the same words. Where a
message did run across one, that message starts the next section, and the sections after it may be numbered
differently once the chat is read again. Until then the screen shows the rest of such a message at the top of the
next section.

## ZIP archives

A ZIP archive (`.zip`) gives two things: the list of the files in it, which is the archive's own text, and each of those
files, unpacked as a document of its own and read as what it is.

The list gives, for each file, its path inside the archive, its size, and when it was last changed as the archive
records it (in the time of the computer that made the archive). The assistant, search and the document screen all see
this list as the archive's text.

When the archive is read, each file in it is unpacked, byte for byte, as a document of its own: fingerprinted, listed on
the Files tab under the archive, described as "A file from the archive", and read like any other document (a PDF, a
Word document, an email, a spreadsheet). Its name is its path inside the archive, such as `Contracts/lease.pdf`. It is
found by search, can be labeled and linked, can be a row of a review table, and its quotations are checked against its
own text. The audit log records which archive each file came from. If its copy is ever missing, the app takes it from
the archive again and checks it against the fingerprint it recorded; it is not saved a second time beside the
originals, since the archive is already there.

The archive is read, and so unpacked, the first time anyone opens it, the assistant reads it, or the automated checks
read the project's folders (which then read each file from it in turn). Reading it again unpacks nothing twice.

The assistant reads the list, then opens a file from it by its path, or by its name when only one file has that name.

Only files named `.zip` are read as archives. Word documents, workbooks and other Office files are ZIP files inside,
and are still read as what they are.

### What is not unpacked

Some files in an archive are listed but not unpacked. The list says why beside each:

- **Protected by a password.** The app does not open password-protected archives.
- **Larger than 200 MB**, the most the app reads of any one file.
- **Past the first 5,000 files**, or past **2 GB** unpacked from one archive in all. An archive can be built to unpack
  into far more than it seems to hold; these limits stop it filling this computer. The sizes are checked before
  anything is unpacked.
- **Clutter a Mac adds** to an archive it makes: the `__MACOSX` folder and `.DS_Store` files.
- **Damaged**: a file whose contents do not match the checksum the archive records, or that unpacks to a different
  size than the archive says.
- **Compressed in a way the app cannot unpack.** Most archives use the usual compression, which it can.

An archive split across several files is not read. Folders are not listed as files; the path of each file says where it
was. A path inside an archive is only ever a name: nothing is written anywhere by it.

### Archives inside archives

A ZIP inside a ZIP is a file like any other: unpacked as a document of its own, whose text is the list of the files in
it. Those files are unpacked when it is read in turn. Archives are unpacked three deep at most: the files of an archive
inside three others are listed but not unpacked.

## Spreadsheets

A workbook (Excel's .xlsx and .xlsm, the older Excel 97–2003 .xls and Excel 5.0/95 .xls, or OpenDocument's .ods from
LibreOffice and others) is read sheet by sheet, in the order of its tabs. Each sheet is a unit the assistant cites,
like a page of a PDF: "sheet 2". A sheet of more than about 20,000 characters is split into parts of whole rows, each
numbered as a sheet of its own and saying which part it is ("rows 1–850, part 1 of 3").

- **Values as the file stores them.** A number is read without its display format: 4500.1, not $4,500.10, and 0.25,
  not 25%. Dates are written out as 2023-03-14 (with the time where there is one), in whichever date system the
  workbook uses (Excel for the Mac once counted from 1904). Time counted past a day, formatted as `[h]:mm`, reads as
  Excel shows it: 30:00, not 06:00. Text is as typed, and a cell's line breaks read as spaces.
- **Formulas** are listed under each sheet's rows, cell by cell (`C14  =SUM(C2:C13)`), beside the value the file
  last saved for the cell. The app does not calculate anything again. A formula reads as Excel writes it in English,
  with commas between arguments, whichever language the workbook was made in: references to other sheets
  (`'Bank 2023'!B4`) and other workbooks (`[Book2.xls]Rates!$A$1`), defined names, Excel's 477 built-in functions,
  add-in functions, and the spaces the author typed. In an .xls:
  - a formula filled down or across is listed at each cell it fills, with that cell's own references;
  - an array formula is shown in braces at each of its cells (`{=SUM(A2:A9*B2:B9)}`), and a cell of a data table as
    `{=TABLE(B1,)}`, as Excel shows them;
  - a formula the app cannot read with certainty (part of the file damaged, or a part of a formula it does not know)
    is listed as "(a formula whose text could not be read)", with its value read as usual, and the line at the top of
    the sheet says how many there are ("3 formulas could not be read"). The app never guesses at a formula.
  A line break typed inside a formula reads as a space.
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

### What is not read in a workbook

Pictures and formatting (colors, bold, merged cells) are not read in any workbook.

An .xlsx, .xlsm or .ods gives its cells, formulas, comments and what it keeps hidden, as described above, and nothing
more. Its hyperlinks, data validation, text boxes, headers and footers, charts, defined names, links to other files and
macros are not read or listed. Only an .xls gives those (see [What else an .xls gives](#what-else-an-xls-gives)).

An Excel 2.x–4.0 workbook (from before 1993) is not read; the app says so, and the file is still acquired and
fingerprinted.

A workbook saved with a password to open asks for it on the document screen, as a Word document does (see [Documents
saved with a password to open](#documents-saved-with-a-password-to-open)); an Excel 5.0/95 one is not opened with a
password, and the app says so.

### What else an .xls gives

Besides its cells, formulas and comments, an .xls is read for what it keeps outside its cells: hyperlinks, data
validation, text boxes, page headers and footers, charts, defined names, links to other files and macros. Each kind is
listed under the sheet's rows, under a heading of its own:

- **Hyperlinks**, with their cells and where they go: a web address, a file, or a place in the workbook, and the
  tooltip shown over them. Quoted, a hyperlink is recorded as `Ledger!A3 (hyperlink)`.
- **Data validation**: the cells a rule is on, what it allows ("a value from the list Open, Closed"), and the input
  and error messages it shows. Quoted, as `Ledger!C2:C10 (data validation)`.
- **Text boxes and shapes**: the words in each, with what it is ("Text box", "Button").
- **Page header and footer**, written out: "left: Draft; right: Page [page] of [pages]".
- **Charts**: what each chart drawn on the sheet plots (`series values: =Data!$B$1:$B$12`) and the words in it. A
  chart sheet says the same; the picture itself is not drawn.

What belongs to the workbook as a whole goes with its first sheet:

- **Defined names** and what each refers to, which sheet it belongs to, and whether it is hidden or a macro
  (`Auto_Open (hidden; a macro): =Macro1!$A$1`).
- **Links to other files**: the other workbooks its formulas refer to, by their path, and DDE links to other programs.
- **Macros**: whether the workbook holds Visual Basic (VBA) macros, and the names of their modules; and its Excel 4.0
  macro sheets. A macro sheet is read like any other sheet, its line at the top saying "Excel 4.0 macro sheet", so its
  formulas are listed. Nothing is ever run, and VBA code is not read.

An Excel 5.0/95 workbook is read the same way, its text in the code page (the character set) the workbook names; its
hyperlinks, data validation and text boxes are not read, and neither is a reference from its formulas to another
workbook. A file cut short is read as far as it goes, and the sheet where it ends says that what came after is missing.

What no workbook gives, an .xls included, is under [What is not read in a workbook](#what-is-not-read-in-a-workbook).

An .xls read by an earlier version of the app lacks the text of its formulas, the lists above and its macro sheets'
cells, and has time past a day written as the time of day. It is read again the next time it is opened or an automated
check runs. Its cells read as before, so quotations from them are still found and cited the same way.

## Documents saved with a password to open

A Word document, an Excel workbook or a PowerPoint presentation (`.pptx`) can be saved with a **password to open**. Such
a file is encrypted, so nothing in it can be read without the password. Open it on the document screen and the app asks
for the password. Give the right one and the document is read like any other.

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
  Excel 97–2003 does encrypt an .xls protected only against changes, with a password of its own that every copy of
  Excel knows; the app opens such a workbook without asking.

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

Text recognition (OCR) reads the printed words in a scan or a picture, so that they can be searched and quoted. It runs
on your computer; the picture is not sent anywhere for it. It reads printed English. Every scanned page of a PDF is read
by OCR, however long the document. Several pages are read at once (up to four, fewer on a computer with few processor
cores), shared by everything reading at the time. A page takes one to two seconds, so a scan of 1,000 pages takes about
half an hour.

Each page is kept as soon as it is read. If the reading stops part way, because the app was closed or a page could not
be read, it goes on from the next page the next time the document is opened, and pages already read are not read
again. Only one page's picture is held at a time for each page being read, so a long scan does not fill the
computer's memory.

A PDF read by an earlier version of the app has at most its first 300 scanned pages read by OCR; later pages keep the
text the file has of its own, which can be a poor earlier reading (wrong digits in dates and numbers) or nothing. Such a
document says so under **Text recognition** in the panel beside the page, naming the pages ("Text recognition has not
read pages 301–1116"), and the assistant is told the same pages when it opens or reads the document. Press **Read again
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

When OCR's reading takes the place of the file's own text, the app keeps that text aside with the reason it was set
aside, and writes it under that page in the document's plain-text version (see [chapter
3](03-files.md#text-versions-of-documents-read-by-ocr)), after a line such as:

```
--- page 3: the file's own text, set aside (the page is a scan with a hidden text layer) ---
```

A page with a picture that has text of its own, and none of these signs, keeps that text.

### What OCR reads, and how it is written

OCR can misread characters, most often digits and names, so:

- pages read by OCR are marked for the assistant, and it is told to look at the picture before relying on a name,
  date or amount;
- a finding that quotes OCR text carries a **read by OCR** label. Check it against the original before confirming;
- the OCR result is saved as a plain-text version of the document, kept as evidence with it but not listed: search,
  the assistant and the check on quotes read it (see [chapter 3](03-files.md#text-versions-of-documents-read-by-ocr));
- a scanned PDF leaves the app **searchable**: when you export its comments, or save it with **Actions › Save
  searchable PDF…**, the words read are laid over the pages as a hidden text layer, so any PDF reader can search and
  copy them while the pages still show the scan (see [chapter 3](03-files.md#a-searchable-pdf-of-a-scan)).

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

On the page, the words are laid over the scan in the order you read it, though the page's text writes headers, footers
and stamps after the body. A selection can therefore begin in a header and run on into the body, or run from the body
into a footer or a stamp. Such a quote is found, as long as each part is where the selection would have passed through:
it ends a header (or the body), and the part after it begins the body (or the footer or stamp), with any whole lines
between. The same words in another order, or beginning partway into a header, are not on the page that way and are
refused.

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
left as they were read, and so is a page where this is not clear.

On a court transcript page with line numbers down the left margin, each number is kept at the start of the line it
numbers (` 12  Q. Where were you that night?`), so the assistant can cite page and line. A quote that runs across two
lines is still found, without the line number between them.

When OCR was unsure of a page, the assistant is told the text is unreliable, usually because of handwriting, a poor
scan or a picture with little writing in it. The document panel counts those pages (see
[below](#when-ocr-was-unsure-of-a-page)).

### Screenshots of text messages

A screenshot of a conversation in a messaging app (text messages, iMessage, WhatsApp, Signal and the like) is a picture,
read by OCR like any other. When the picture is laid out as a message thread, the app also writes each message under a
line saying which side of the screen it is on, because plain lines would run the two sides together and say nothing of
who wrote what:

```
Ana Diaz

Tue, Mar 14 at 9:30 AM

[message on the left]
Did the deposit go out on the
14th like we agreed?

[message on the right]
Yes. $4,500 to the account
ending 2210.
```

The side comes from where the words sit in the picture, the same way on every computer. The line in brackets is the
app's and is not in the picture; the assistant is told not to quote it. Times, dates, a name over a message in a group
chat, "Delivered" and the bar at the top are written as they read, with no side.

Only the side is written, never a name. By the convention of messaging apps the right side is the person whose phone
the screenshot was taken on, and the name at the top is the other person; the picture does not say whose phone that
was, so that is for you to establish from elsewhere.

A picture is taken for a thread only when the signs are strong: it is no wider than it is tall, its letters are as
large as a phone draws them, no line is long, and it holds at least four messages, some starting down the left edge
and some set in and ending near the right. Anything else is written as plain lines, so a thread of three messages,
a screenshot from a tablet or a computer, and a thread where only one side wrote have no side lines.

What to check against the picture:

- **A very short message can be missing.** OCR sometimes does not read a bubble of one short word ("OK", "Yes") at
  all, and nothing in the text shows the gap.
- **A dark screen loses a side.** On a screenshot taken in dark mode, the colored bubbles (usually the right side's)
  are often not read at all. Such a picture is not written as a thread, and its text holds only the other side.
- **Emoji, pictures and voice notes in the thread are not text** and are not written.
- **The order is top to bottom**, as on the screen. The times are only those the screenshot shows.

A screenshot read by OCR in an earlier version of the app keeps the text it had; to have its sides written, read it
again (see [Reading again](#reading-again)). To bring in the conversation itself rather than pictures of it, export the
chat from the app where you can: an export has every message, its sender and its time (see [WhatsApp chat
exports](#whatsapp-chat-exports)).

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
left out. The rest of the page's text is written as usual, and so is a page with no table.

A group of words OCR was mostly unsure of is not made into a table. A figure, a screenshot or a chart's labels, read as
noise, fall into rows and columns as easily as a table does, and written as a table they would look more certain than
they are. When the median confidence of the words in what would be the table is under 60 percent, the lines stay lines
of the page.

A quote that runs across the cells of a row is found: the bars between cells and the row of dashes under the heading
are not counted. The assistant is told that a page has tables, that a cell is quoted as it stands, and that a cell may
be in the wrong column on a poor scan, so it looks at the picture when a figure matters.

The tables are part of the page's text: you see them on the page, and search and the assistant read them as tables.
They are not shown again beside the page.

An earlier version of the app let a person say that a table was not a table. The app no longer offers that. A table
someone said was not one still reads as plain lines where it was.

### Reading again

To make the app read a document again, open a PDF, picture or HEIC photograph and choose **Actions › Read again with
text recognition** in the panel beside the page. The app throws away the text, words and tables it kept for the document
and reads them again, which can take as long as the first reading did; the document is listed at the bottom of the
sidebar meanwhile. The page then shows the new words, and the reading is recorded in the audit log as the document
opened to read it again. A copy the app made, such as a text version, cannot be read again; read its original. Viewers
cannot read again ([roles](10-teams.md#roles)).

Only a PDF, a picture or a HEIC photograph is read again this way. For every kind of file, [What is read again, and
when](#what-is-read-again-and-when) says whether a document read by an earlier version of the app is read again on its
own.

Earlier versions of the app put a page's words together a little differently. A document read by OCR in an earlier
version keeps the text version made then, and is read the current way only when you read it again. A document that has
no text version yet is read the current way when it is first opened. The recognizer's name, as the text version states
it, ends with the version of how a page's words are put together ("page layout 3" since a screenshot of a message thread
is written with each message's side), so a change there is a new reading on record.

Reading a document again adds a second plain-text version in two cases:

- the version on record was made the earlier way, by an earlier version of the app or with other settings, so the new
  reading is the first made the current way;
- the version on record was made the current way, and the new reading came out with different words.

The second version is kept beside the first, which stays on record and reads as the words it held, so a finding that
quoted it is still checked against those words. A reading that comes out with the same words as the version on record
adds none, so reading it again after that, with the same settings, adds no further version.

A highlight or a quote on a word that is now read differently is checked against the page's words as they are now; see
[chapter 15](15-limits-and-troubleshooting.md#troubleshooting).

### When OCR was unsure of a page

When OCR read a page with little confidence (under 60%), the panel beside the page says so, for example "Text
recognition was unsure of 3 pages (pages 4, 9, 12). The words it read there may be wrong." Each page number goes to
that page, and with more than six pages, **Next unsure page** goes to the next one. Beside it is **Have a model
read this document**. It opens the same dialog as **Transcribe…**, with **From page pictures** already chosen, so only
models that can read pictures are offered (see [Formatted transcripts](#formatted-transcripts)). Nothing is sent until
you press the dialog's button, and it names where the pictures go first. Each page sent is logged.

![The panel beside a long scan: the pages text recognition was unsure of, as links, with Next unsure page and Have a model read this document](../screens/text-recognition.png)

## What is read again, and when

A newer version of the app often reads a kind of file more fully than an earlier one did. Some kinds are then read
again on their own. Others keep the reading they had until you press **Actions › Read again with text recognition**
(see [Reading again](#reading-again)), so that words already highlighted and quoted do not change unasked.

| Kind of file | What a reading by an earlier version lacks | Read again on its own? |
|---|---|---|
| Scanned PDF, picture or HEIC photograph read by OCR | Its words are put together the earlier way; a [screenshot of a message thread](#screenshots-of-text-messages) has no side lines | No. Only when you press **Read again with text recognition**. A document with no text version yet is read the current way when first opened. |
| PDF with more than 300 scanned pages | The scanned pages after the first 300 are not read by OCR (see [Text read by OCR](#text-read-by-ocr)) | No. Only when you press **Read again with text recognition**. |
| A part split from a file | Whatever its file's reading lacks | Never on its own account: it follows its file. Read the file again. |
| Word document (.docx) | Notes, headers and comments; deleted, moved and hidden text are not marked (see [Word documents](#word-documents)) | Yes, the next time it is opened or an automated check runs. |
| PowerPoint presentation | Everything: an earlier version passed it over (see [PowerPoint presentations](#powerpoint-presentations)) | Yes, the next time it is searched, opened or an automated check runs. |
| Excel 97 to 2003 or 5.0/95 workbook (.xls) | The text of its formulas, the lists of [what else an .xls gives](#what-else-an-xls-gives) and its macro sheets' cells; time past a day is written as the time of day | Yes, the next time it is opened or an automated check runs. Its cells read as before. |
| Other workbooks (.xlsx, .xlsm, .ods) | Time past a day is written as the time of day (see [Spreadsheets](#spreadsheets)) | Yes, the next time it is opened or an automated check runs. |
| WhatsApp chat read as plain text before December 6, 2026 | It is cut into sections as plain text, so a message can run across two sections (see [WhatsApp chat exports](#whatsapp-chat-exports)) | No, and **Read again with text recognition** is not offered for a text file. It keeps the sections it had for as long as the app keeps that reading. |
| Formatted transcript | Lines kept apart as on the page; its account on a last page of its own (see [Formatted transcripts](#formatted-transcripts)) | Never. It is a PDF and does not change. Make a new one with **Transcribe…**. |

## Formatted transcripts

OCR gives plain text and loses most of the layout: a form loses which answer goes with which question, and a table the
app does not find (see [Tables on a scanned page](#tables-on-a-scanned-page)) becomes a run of words. Where that matters
for a scan or photograph, make a transcript in one of two ways: from the document, or in a session.

### Making a formatted transcript

**From the document:** open a PDF or picture and choose **Actions › Transcribe…** at the head of its details (it is
also on the file's row on the Files tab), then choose how. It starts on what the project's **Project settings** say
transcripts are made from, the scanned text unless you chose page pictures there ([chapter
2](02-projects-and-sessions.md#project-settings)):

- **From the scanned text:** works with any model. Only the words read on this computer are sent, with where each line
  sits on the page; no picture leaves the computer. The words that come back are compared with the scanned text,
  and any word added, dropped or changed is listed on that page as **[Check: …]**. The model is asked to answer
  without thinking first, so this takes about a second a page. A word the scan reading got wrong stays wrong.
- **From page pictures:** best for handwriting and faded pages. Only models that can read pictures, or are not
  checked yet (marked **not checked yet**), are offered. A model that turns out not to read pictures is left out
  after that.

The **AI model** choice opens the same searchable list as the project's settings
([chapter 2](02-projects-and-sessions.md#project-settings)): each provider you have set up with all the models it
offers, found by typing a few of a model's letters, so a transcript can be made with another of a provider's models
than the one it was set up with.

The dialog says whether the model is private or public before anything is sent. Viewers cannot make transcripts
([roles](10-teams.md#roles)).

You do not have to wait with it. While it works, press **Keep working** or close the dialog: the transcript goes
on being written, and the sidebar lists it at the bottom, beside documents being read by text recognition, with
what it is doing, how many pages are done, for how long, and a bar (point at it to see which model is writing it).
Click it there to open the document. When it is done, a notice says the transcript is saved under the original,
or why it was not.

**In a session:** ask the assistant, for example "Transcribe the invoice scan, keeping its table." It works the way
the project's **Project settings** say: from the scanned text, with the session's model, or from page pictures, with
the session's model if it reads pictures and otherwise with the project's **Model for pictures**. A session whose
model cannot read pictures, in a project with no model for pictures, is told so and makes none from pictures. It can
also decide to make one itself.

### Sending as a batch

With Claude, OpenAI, Qwen or Moonshot (Kimi), the dialog also asks when:

- **Now:** it works while you watch, at the usual price.
- **Within 24 hours:** every page is sent at once as a batch, which those providers charge less for: about half
  price (Moonshot: about 40% less). You can close the dialog and keep working. The batch is listed under **Sent as
  a batch** on the Files tab, with how many pages are answered. The app checks every few minutes, and also when it
  starts again after being closed; **Check now** asks straight away. When the answers are in, the transcript is
  saved under the original as usual. **Cancel batch…** stops a waiting batch and saves nothing.

A batch is not covered by zero data retention. The provider holds the pages until the answers are collected, and
the app then deletes them there; Anthropic says it keeps batch requests and results for up to 29 days. So the
choice is not offered for a model set to zero-retention hosts only. Each page is logged when the batch is sent,
and each answer when it comes back, with the batch's id.

### How a page is written

From page pictures, the model looks at each page and writes it out in the layout of the original: headings, paragraphs,
numbered lists, tables, bold and italic text, form fields and tick boxes. What is not text is described in brackets,
such as [logo: Acme Ltd] or [handwritten: …], and words it cannot read are marked [illegible] rather than guessed.

**Lines that are separate on the page stay separate where they carry meaning.** The model is asked to write a
sentence that the page only wraps at its edge on one line, and to write an address, a letterhead, a signature block,
a poem or a form one line under the other. A line the model wrote that is 60 characters or fewer and is followed by
another line of the same paragraph ends there, so a letterhead prints as the lines it was ("Wisconsin Department of
Justice", then "Division of Law Enforcement Services", then the address) and does not run together as one paragraph. A
longer line is joined to the next, so a paragraph the model wrapped at the width of a line still prints as a
paragraph. A transcript made before lines were kept this way is a PDF and does not change; neither does a frozen copy.

- **Each page picture is sent to the model**, one call per page (four pages at a time, retried if the provider asks
  to slow down), and logged like every other model call. The audit log shows the model's address for that document,
  marked "+ picture".
- There is no page limit; a long document just takes longer. A PDF page with no picture on it keeps the text taken
  from the file.
- A page the model could not transcribe keeps its earlier OCR text, and the transcript says so on that page.

### How stamps and notes are written

A stamp, seal, sticker, handwritten note, signature or margin note that sits on top of the text, or apart from it, is
written as a thing of its own, with where it sits on the page, and is **drawn in place over the page**: a stamp outlined
in red and a little crooked, a seal in blue, a sticker in yellow, handwriting in a script face, a signature as a labeled
mark, a margin note in a dashed box. Each carries its kind in small capitals above its words. The text under it is
written whole, as if the thing were lifted off, and shows through; nothing is covered by a solid block. The words of a
stamp, seal or note are part of the page's text: they can be searched, selected, highlighted and quoted like any other
words of that page.

The place the model gave is where the thing starts and the least room it takes. It grows as wide as its longest line
needs, so the words of a stamp do not wrap because the model judged the box narrow, and the lines the model wrote inside
it stay lines (RECEIVED over MAR 30 2006, as stamped). A thing that would run past the right edge of the page moves left
to stay on it, and its words wrap only if even the whole width of the page is not enough. Where the model gave no usable
place, the thing is printed as a small labeled box in the text where it occurs, such as **Stamp: RECEIVED MAR 30 2006**.

Only these things are drawn: any other markup a model writes (a link, a picture, a script) is printed as the words it
was, and nothing is fetched or run. Where a model keeps to the older brackets, those print as they are written.

### Pages and the last page

**Page n of the transcript is page n of the original.** Each page of the original is printed on exactly one page of
the transcript, with a small "page n of the original" line above it. A page that would run over is printed in
smaller type until it fits, no smaller than about 65% of the usual size (body text about 6.8 point, table text
about 6.3), so a dense table stays on its page and can still be read. A page that still does not fit at that size
runs onto more than one sheet, says so in a line at its top, and is listed on the last page; the pages after it
are then further on in the transcript than their numbers, and scrolling beside the original follows the lines
instead (see [chapter 3](03-files.md#a-document-beside-its-transcription)). A page of a PDF that is wider than it
is tall is printed in landscape; a picture is always printed upright.

**The last page is about the transcript, not the document.** After the pages of the original comes a page headed
**About this transcript**: what it was made from (the original's SHA-256), which model wrote it and when, whether it
was made from pictures or from the scanned words, the warning that a model wrote it, and a note for any page that
was not transcribed, was cut off at the model's limit or runs over. A transcript of eight pages thus has nine, and
its ninth is not a page of the original: a quote from it checks against that page like any other, but it matches
nothing in the original.

Every page, that one included, has the transcript's signature in its footer: the transcript's name, the first sixteen
characters of the original's SHA-256, and "page x of y". A transcript made by an earlier version of the app keeps its
account at the top of page 1, and opens and lines up as it did.

### Where a transcript is saved, and making another

The transcript is saved as one PDF listed under the original, named after it and ending `.transcribed.pdf`, and it
opens when it is done (see [chapter 3](03-files.md#formatted-transcripts-written-by-a-model)). If one already
exists, the assistant reads that one; ask it for a new one, or press **Transcribe…** again, to make another. Each
is kept.

A transcript that came out wrong can be deleted, with the findings made on it, and made again
([chapter 3](03-files.md#deleting-a-transcript-or-text-version)).

## Pictures

A picture (PNG, JPEG, WebP, BMP, GIF or HEIC) is read in one of two ways, by what it shows:

- **A photograph or screenshot of a document** is read by text recognition (OCR) on this computer: the app reads the
  printed text in the picture (see [Text read by OCR](#text-read-by-ocr)). Its words can be quoted in a finding,
  labeled "read by OCR".
- **A photograph of something else** has no words to quote, so it cannot be quoted in a finding. The assistant reads
  the details stored inside the file (such as its author, dates and the software that made it), and the model can look
  at it.

A HEIC photograph is shown from a PNG copy the app makes (see [HEIC photographs](#heic-photographs)). Handwriting in a
picture is a case of its own (see [Handwriting](#handwriting)).

The assistant can report a photograph's camera, capture time, editing software and GPS position, or that this
information has been removed. It can also look at the picture. Looking **sends the picture to the model**.

What it says about a picture is its own observation. It is told not to identify people by their face, and not to
state that a picture or signature is genuine or altered; it reports what it sees as something to corroborate.

## Video

The assistant reads a video (MP4, MOV or WebM) as frames: up to 40 spread across it, no closer than a second apart,
with any writing on screen read by OCR. The model can look at frames. What is said is read from a speech transcript,
once you make one (see [Speech in recordings and video](#speech-in-recordings-and-video)).

![A sheet of frames from a screen recording](../screens/video-overview-sheet.jpg)

- **Looking through a video** shows the model one sheet of frames spread across the video or a part of it.
- **Looking at a moment** shows one frame at full size.
- **On-screen writing** in a screen recording or a filmed document is read, searchable and citable. A finding shows
  the frame and its time, for example "frame 5 at 0:04".
- **What is said** can be quoted from its speech transcript, with the time.

Limits to keep in mind:

- at most 40 frames are sampled for text, however long the video, and no two are closer than a second apart;
- what happens between frames is not seen;
- what is said is not read until you make a speech transcript (see below).

Videos are unpacked and played on your computer. MP4, MOV and WebM files in the common encodings work; some encodings
(HEVC on some computers) do not, and the assistant will say so. AVI files are not supported.

**Reviewing a video yourself.** Separately from the assistant, you can play a video in the app, capture frames with
their time, and write comments and notes on them. See [Reviewing a video in chapter 3](03-files.md#reviewing-a-video).

## Speech in recordings and video

The app can write out what is said in a sound recording or a video's soundtrack. The result is a speech transcript:
a text document with one line for each stretch of speech and the time it was said, for example
`[0:42 - 0:51] We agreed to delay the shipment.`

A sound recording (MP3, WAV, M4A, AAC, OGG, Opus or FLAC) is not read until it has a speech transcript, and neither is
what is said in a video. A finding quotes the speech transcript, with the time.

### Making a speech transcript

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

### On this computer

It runs on your computer, unless you choose a provider. Done on this computer, the recording is not sent to any
model or provider. The work is done by Whisper base, a speech model published by OpenAI, running inside the app with
no network access.

### With a provider

If you have connected **Groq**, **DeepInfra** or **OpenRouter** as a provider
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

### The speech model is downloaded once

It does not come with the app. The first time you make a speech transcript on this computer, the dialog says so and
the button reads **Download and transcribe** (or, when you ask the assistant, it tells you it will download it). The app then fetches about 132 MB from
`huggingface.co/onnx-community/whisper-base`, checks every file against the fingerprint the app expects, and records
the download in the audit log. Nothing about you or your documents is sent, but that site learns that your computer
asked. After that no connection is needed. On a computer with no internet connection, the dialog lists the files to
fetch elsewhere and the folder to put them in; they are checked the same way before they are used.

### Following it while it works

While it works, the dialog says what it is doing (downloading the model, unpacking the sound,
starting the recognizer, writing out, saving). It shows the recording as a strip of its loudness: what has been
written out, what is still to come and the quiet stretches it skips, with a marker where it has got to. Once it has
heard enough to measure its speed, it gives the time left, and the latest lines appear as they are written.

You do not have to wait. Press **Keep working** (or close the dialog) and the transcription goes on, listed at the
bottom of the sidebar with how far it has got. Click it there to see the full progress again or to stop it. When it
is done the sidebar says so, with a notification if the app is in the background; **Open transcript** opens it, and
the cross puts it away. A transcription the assistant asked for in a session is listed the same way. Downloading the
model can be stopped too.

### What to keep in mind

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
