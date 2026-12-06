# 3. Files

The **Files** tab lists and searches every file in the project's folders, opened or not. Any document, from there or
from a citation, opens on the document screen: read it page by page, mark it up, and see what has been found in it.

In this chapter:

- [Organizing files](#organizing-files-labels-links-and-a-timeline): [the list](#the-list), [the graph](#the-graph) of
  linked files and [the timeline](#the-timeline).
- [Searching every document](#searching-every-document), by its words or [by meaning](#search-by-meaning).
- [The document screen](#the-document-screen): reading a PDF, text document, spreadsheet, email or video; a scan
  [beside its transcript](#a-document-beside-its-transcription);
  [any two documents side by side](#any-two-documents-side-by-side); and
  [exporting a document's comments](#exporting-a-documents-comments) as a PDF or a Word document.
- [Files that hold several documents](#files-that-hold-several-documents): splitting a volume of exhibits.
- [Copies the app makes](#copies-the-app-makes): transcripts, text versions, and
  [a searchable PDF of a scan](#a-searchable-pdf-of-a-scan).

## Organizing files: labels, links and a timeline

The **Files** tab has four views, chosen with the icon buttons at the top right: **List**, **Graph**, **Timeline** and
**Search** (see [Searching every document](#searching-every-document)). Ask the assistant to organize the project, for
example: "Give every file a title, a category, its language and the date it was written, and link the files that
belong together." It fills in the labels and links the views show.

A **title** says what a document is when its file name does not: "Reading Procedures, Class of 2018" for
`P001.pdf`. It appears beside the file name, which is never changed. The assistant can label a file from its name
alone, but is told to open it before stating its title (taken from the document's own heading), language, parties or
date. A date is only as good as its stated source.

Only files are labeled and linked; a folder labeled in an earlier version of the app is left out of the list and the
graph. Any file name on these views opens the file on the document screen (see [The document screen](#the-document-screen)),
where you can also edit its labels and link it to another file.

Labels belong to the project, and nothing is written to the files or their storage. In a shared project, labels and
links are shared with its members.

### The list

![The Files list: every file in the project with its title and folder under its name, its category and its tags](../screens/files-list.png)

The **List** view shows every file in the project's folders, labeled files first, with title, category, tags and date
where it has them, and its size (in KB, MB or GB, rolling to the next unit before it reaches 1000; point at it for the
exact number of bytes). Press a column's heading to sort by it. When the app has just started, the list shows what the
folders held the last time it looked, without waiting for them, then looks again and updates itself if anything was
added, renamed or removed. Under each file are the copies the app made from it (OCR text, formatted transcripts,
frozen PDFs, captured frames) and the documents split from it, in page order (see
[Files that hold several documents](#files-that-hold-several-documents)). A plain-text file that is a copy of another
file in the folders is listed under that file too, marked "↳" and "Text copy of _the file_", and counted apart, for
example "136 files · 100 text copies" (see [Text copies in your folders](#text-copies-in-your-folders)).

- **Labeling:** edit any file's category, tags and date here. An empty category or date shows a dash; point at the
  date or click in it to see the form it takes (YYYY-MM-DD). Type a tag in **+ tag** and press Enter, or separate
  several with commas. Existing tags are suggested as you type; a tag the file already has is pointed out, not added
  twice.
- **Narrowing:** use the filter box (it matches name, title, category or tag), the **Tags** menu (files with any, or
  all, of the chosen tags), or **Filters** (categories, a range of dates written, and whether a file is labeled, has a
  date or has tags). A date range leaves out files with no date. The filters share a line with the view buttons; the
  count of files shown is on the line under them, with **Clear filters** to show them all.
- **Scrolling:** the table scrolls in a box of its own, with its column names kept at the top of the box. In a narrow
  window its columns scroll sideways inside the box.
- A note above the list names any folder this computer cannot read (no account connected for it). Very large projects
  list the first 5,000 files.

### The graph

![The graph: each linked file a point and each link an arrow, here search warrants joined to their supporting affidavits among other linked files, with the grounds for each link in the table below](../screens/graph.png)

The **Graph** view shows the files joined by their recorded relationships ("is a later version of", "is attached to",
"replies to"), with a table below giving each link's grounds. The assistant records links when asked; you can add one
on the document screen (see [Linked files](#linked-files)). A file that mentions another with **@** in a highlight's
comment, a reply or a finding is linked to it as well, by a **dashed line** labeled "mentions". In the table, such a
link's grounds list where the mention is written ("A highlight on page 3"); each opens the document there. A mention
link has no **Remove link**: it goes when the mention is edited out of the text.

- **Move around:** zoom by pinching on a trackpad or holding Cmd (Ctrl on Windows and Linux) and scrolling. Drag the
  background to move, or use **−**, **+** and **Fit**. A plain scroll moves the page, keeping the table in reach. On
  the keyboard, plus and minus zoom, the arrow keys move, and 0 shows everything.
- **Rearrange:** drag a file, or drag a link to move the two files it joins; the others shift to make room. What you
  place stays put, marked with a ring. **Tidy up** lets everything return to where its links pull it.
- **Focus:** select a file to see only its links. Double-click a file to go to its line in the list, or a link to its
  line, with its grounds, in the table.
- The arrangement is kept on this computer only, not in the project; teammates arrange their own.

### The timeline

![The timeline: the filter by file name and "110 dated documents · 10 without a date" on the bar beside the view buttons, and under it one line of time with 2003 and 2004 as headings, each document at its date with its title and where the date came from](../screens/timeline.png)

The **Timeline** view shows documents in the order they were **written**, by the date on or in each document, not when
the file was created or copied. Each date says where it came from. It is drawn as the chronology is: one line of time,
each year a heading with how many documents it has, kept at the top while its documents scroll under it, and a day
said once for the documents that share it. **Filter by file name**, on the bar beside the view buttons, keeps only the
documents whose file name has every word you type, in any order and without regard to capitals; under it is how many
of the dated documents are shown, and how many labeled files have no date yet. The events the documents describe go in
the [chronology](06-chronology.md).

## Searching every document

The **Search** view (the magnifying-glass button at the top right of the **Files** tab) searches the words of every
document in the project, along with its findings, highlights, review-table answers and file tags. With
[search by meaning](#search-by-meaning) turned on, it also finds pages that say the same thing in other words. Its
search box is on the line with the view buttons. The assistant can run the same search. Before you search, the view
offers the project's most-used tags; press one to search for it. Results list, in order: findings and highlights whose words
match (not rejected findings), answers in the review tables whose words match (the answer, its quotations, its
question or its document; not rejected answers), files whose tags match, then matches in the documents. An answer
opens its table on the Review tab, at its cell. When nothing matches, the view says what was searched and suggests one
word at a time, a word ending in `*`, or tags close to the words.

![Search results across trial transcripts and a brief](../screens/search.png)

How search works depends on where the documents are.

**Every document the app has read is searched word for word**, page by page, from its search index: files read by
the [automated checks](11-automated-checks.md), files in folders on this computer, and any document opened by you, a
teammate or the assistant. Type words that must all be on one page, or an exact phrase in "double quotes". A `*`
stands for any letters: `admi*` finds admission, admitted and admit. Results show the page and the words around the
match; click one to open the document at that page. A hit on a page that belongs to a document split from a file
(an exhibit in a volume) is listed under that document, with where it comes from: **State's Exhibit 302.pdf · page 2 ·
pages 3–5 of Exhibits Volume 13.pdf**, and opens the document at the page found. The same passage is not listed again
under the file.

- **The index is kept in the app's database on this computer**, one entry per page, so a search looks words up
  rather than reading every document. It holds only the newest version read of each file and drops files gone from
  the folders. It holds the text of every document read, so it is a copy of their content kept even when
  [**Keep a sealed copy of every document opened**](12-audit-evidence-and-export.md#no-copies-are-kept-unless-you-ask)
  (Settings › Cloud storage) is off. **Delete the search text…** under the results removes it; the next search or
  automated check rebuilds it.
- **Folders on this computer are read when added, and on the first search.** A folder on this computer is read when
  you add it, by the automated check that runs then. If that has not happened, the first search reads every file in
  it, up to 5,000, fingerprinting and recording each as evidence as if the assistant had opened it, and reading scans
  by text recognition (OCR). After that, a file is read again only if it has changed.
- **Cloud files are read by the automated checks.** **Download and check all files** on the Automated checks tab
  downloads every file in the project's Dropbox or OneDrive folders and indexes its words. Until then, a cloud file
  nobody has opened is not searched word for word.

**Folders in cloud storage** (Dropbox or OneDrive) are also searched by that storage service, inside the project's
folder, so files not yet downloaded can be found:

- These results are files only, with no page or snippet. The service decides what matches: file names, and contents
  where it indexes them. Dropbox searches inside documents only on some plans, and may not read scans or every file
  type.
- **The words you type are sent to the service.** The audit log records the search and which service received it.
- Each service returns up to 50 files; if there may be more, the results say so. Narrow the words.
- Clicking a result downloads, fingerprints and records the file as evidence. It is removed from this computer when
  no longer being read, unless sealed copies are kept.

A project with both kinds of folder shows both kinds of result.

### Search by meaning

Word search finds the words you type. **Search by meaning** also finds pages that say the same thing in other words:
"where was the key found" finds the reports of the key turning up on the bedroom floor and being collected, whether or
not the page says "found". It is off until you turn it on under **Settings › This computer**
([chapter 1](01-getting-started.md#appearance-and-the-data-folder)), each person on their own computer.

![Near in meaning, under a search for "where was the key found": pages of a post-conviction motion and the investigative report describing the key on the bedroom floor and its collection, each 73% to 77% near, with the passage that matched](../screens/search-meaning.png)

- **Results.** Under the word matches, **Near in meaning** lists up to 12 pages, nearest first, each with the passage
  that matched and how near it is (**77% near**). A page the words already found is not listed again. Only pages at
  least 50% near are offered; below that, the passages rarely answer the question. Click one to open the document at
  that page. While documents are still being worked through, the section says how many of them it covers so far.
- **What it searches.** The text of every document in the search index above, the transcripts the app made (OCR text,
  formatted and speech transcripts, and the documents the assistant wrote), and the attachments taken out of emails. A
  transcript is added as soon as it is made; a document as soon as it is read.
- **It works in the background**, starting a few seconds after the app opens and whenever a document or transcript
  is added, and pauses while an assistant is answering. A document is worked through again only when its text
  changes. On a computer with a graphics processor this takes a few minutes for a few hundred documents (the 242
  documents of the Avery case files, 9,587 passages, in under three minutes); without one it uses the processor and
  takes about five times as long.
- **Nothing leaves the computer.** The model runs inside the app, with no network access. It is downloaded once when
  you turn search by meaning on (see [How it works](#how-it-works)). The audit log records the download and each time
  search by meaning is turned on or off.
- **English only.** The model was trained on English; a page in another language is matched poorly or not at all.
  Word search is unaffected.
- **The assistant uses it too.** When the assistant searches the project, it gets the pages near in meaning along
  with the word matches, and is told they are to be read before they are relied on.
- **Turning it off** deletes the vectors and the passages kept with them; the model stays on this computer, so turning
  it on again needs no download.

A page near in meaning is a lead, not a match: read it. Two passages can be close because they share a subject (two
searches of the same house) rather than an answer.

Not finding a word is not proof it is absent. People use other words, OCR misreads, and a storage service
searches only what it has indexed. Search by meaning narrows the first gap; it does not close it.

#### How it works

Each page is cut into passages of about 180 words, overlapping a little, and each passage is turned into a list of
numbers (a vector) that stands for what it says. A search turns your words into a vector the same way and finds the
passages whose vectors are closest. The model is BGE small English v1.5 (published by BAAI). The download is about 67
MB from `huggingface.co/Xenova/bge-small-en-v1.5`, each file checked against the fingerprint the app expects.

## The document screen

Click a file's name anywhere in a project to open it here: on the **Files** tab (list, graph table and timeline),
under a finding's quote, or in a session's steps. Opening is recorded like any other access; a file nobody has opened
yet is acquired and fingerprinted first.

The page is on the left. The side panel on the right shows the file's details, its linked files, findings, chronology
facts that quote it, and highlights. The button at the top right hides and shows the panel. A document with a text
version or a formatted transcript can be shown beside it (see
[A document beside its transcription](#a-document-beside-its-transcription)).

A Word document or a workbook saved with a password to open shows **This document is protected with a password** in
place of the page. Type the password in the **Password** field and press **Open**. A password that opens it is kept
for the project on this computer, so you are not asked again for a document it opens (see
[chapter 14](14-file-types.md#documents-saved-with-a-password-to-open)).

### File details

The **Actions** menu, at the head of a document's details, holds what can be done to the document. It lists those of
the actions below that apply to it. Viewers, who cannot change the project, have only **Save searchable PDF…**, on a scan.

**Edit details** sets the file's title, category, tags and date written, with that date's source: the same labels the
Files tab shows and the assistant sets. A frozen copy shares the labels of the document it was made from. Nothing is
written to the file.

**Transcribe…**, on a scan, PDF or picture, has an AI model write the document out in the original's
layout, as a PDF saved beside it (see [Formatted transcripts](14-file-types.md#formatted-transcripts) in chapter 14).

**Split into documents…**, on an original PDF, looks for the separate documents the file holds and
lets you split it into them (see [Files that hold several documents](#files-that-hold-several-documents)).

**Read again with text recognition**, on a PDF, picture or HEIC photograph, throws away the words and tables read from
it and reads it again. When text recognition was unsure of some pages, the panel counts them and offers **Have a model
read this document** (see [Reading again](14-file-types.md#reading-again) in chapter 14). Each page number in the
sentence about unsure pages goes to that page when pressed, and **Next unsure page** goes to the next after the one in
view.

**Save searchable PDF…**, on an original PDF the recognizer has read or a part split from one, saves a copy with the
words laid over its pages as hidden text (see [A searchable PDF of a scan](#a-searchable-pdf-of-a-scan)).

A document opened before its text was read, as a long scan is the first time, shows its pages at once. The panel's
notes about the reading (the pages text recognition was unsure of, a table on the page, a file that looks like several
documents) appear when the reading ends, without the pages moving. While the reading goes on, the panel says
**Reading the pages now** under **Text recognition**, with how many are read, and **Read again with text recognition**
waits until it ends.

Buttons in the panel move to a second line when the panel is too narrow for them in one.

### Moving between pages

A PDF of more than one page has a page navigator at the top, beside the zoom buttons, showing the page in view and
the total, for example **12 of 231**. **‹** and **›** go back or forward a page; or click the number, type a page and
press Enter. On a document that was split from a larger file, the navigator also gives the page's place in that file,
for example **1 of 3 (page 3 of the file)**. When the window or a pane runs short of room, the total is left out and
only the page number stays (point at it to see the total), and then the zoom figure (**100%**) too, leaving **−** and
**+**.

### A document beside its transcription

A scan or picture a model has written out has a **formatted transcript** (see
[Copies the app makes](#copies-the-app-makes)). To read one against the other, press **View transcript** at the top
of the original, or **View original** at the top of the formatted transcript. Both open the same screen in the same
window: the original on the left, the transcript on the right, whichever you started from. A document without one
shows no button; make a transcript with **Transcribe…** first. (The plain text OCR reads from a scan is not offered
here: see [Text versions of documents read by OCR](#text-versions-of-documents-read-by-ocr).)
Opening a document from the Files tab, a citation or a search shows it alone.

![A scanned laboratory report beside its formatted transcript, on a page with a table](../screens/side-by-side.png)

- **The title.** The top of the screen is the original's title, as on a document alone: the title set under **File
  details** when there is one, otherwise the file's name. A title too long for the window is cut short with an
  ellipsis, and its whole is shown when you rest the pointer on it. It is not repeated in the panes.
- **Each pane's bar** says what the pane is: **Original** on the left, and on the right which transcript it shows, for
  example **Formatted transcript written by …**. When the original has more than one, a list there chooses which is
  shown, in the order they were made. While the document is still being read for the first time, the right pane
  says **Reading the pages with text recognition** with how many pages are read, and opens when the reading ends; the
  original is shown at once on the left.
- **The file's name and hash.** The **i** beside a pane's name shows that document's file name, its full SHA-256 hash
  (select it, or press **Copy the hash**) and how many pages it has; for the right pane it also says **Made from** the
  original and **Made by** the recognizer or model that wrote it. It opens when you rest the pointer on it or tab to it,
  stays open when you press it, and closes with Esc or a press anywhere else.
- **The divider.** Drag the bar between the panes to give one more room, or focus it and press the left and right
  arrows (hold Shift for larger steps). Double-click it, or press Home, to share the width equally. Where you leave it
  is remembered on this computer, for every document.
- **Linked scrolling.** Scroll either pane and the other follows to the same page, and to the same fraction of the way
  down it, so a page and its text stay level though they are not the same height. The page navigator in either pane
  moves both. **Link scrolling** at the top right turns this off, to look at page 3 of one against page 4 of the
  other, and on again.
  - **The same number of pages.** A transcript the app makes has one page for each page of the original and then its
    own last page, **About this transcript**. The two are matched page for page, and that last page sits past the end
    of the original. While the panes match page for page there is no **i** beside **Link scrolling**.
  - **Different numbers of pages.** A long original page can run onto two pages of a formatted transcript, and a
    cover adds one. The app then uses the **page 4 of the original** line that a formatted transcript prints before
    each page it made, so page 4 of the original stays level with the transcript's page for it however many pages the
    transcript has. An **i** appears beside **Link scrolling** at the top and says **The transcription has more
    pages, so scrolling follows its “page n of the original” lines.**
  - **When those lines cannot all be found, in order,** the **i** says **These have different numbers of pages, so
    scrolling keeps to how far through each you are.** and the panes are matched by how far through the whole of each
    they are.
- **The buttons in a pane's bar.** A pane that has pages shows its page navigator and zoom buttons; the **×** closes
  the pane. Everything else is in the **⋯** menu (**More for the original**, **More for the transcription**):
  **Highlight an area**, **Place a numbered point** and **Export** (and, where they apply, **Open the original**,
  **Open the frozen copy** and **Open the file**). While highlighting areas or placing points is on, a button for it
  shows beside **⋯**; press it, or Esc, to stop.
- **Each pane is a document screen.** Select words, highlight, draw areas, write findings and add to the chronology in
  either pane, as on a document alone. A highlight made in the transcription is made on the transcription, and its card in
  the panel says it is also recorded against the original.
- **The details panel** is one column shared by both. It shows the details of the pane you touched last: that pane's
  bar has a line in the accent color under it, and the panel's first line says **Details of the original** or
  **Details of the transcription** (or the document's name, beside another document). The panel button at the top
  hides and shows it.
- **Going between one document and two.** Pressing **View transcript**, or closing a pane, does not read the document
  again. The app keeps a document for a few seconds after its last screen closes, long enough to open it on the next
  screen, and lets it go after that as it does anywhere else.
- **Closing a pane.** The **×** at the right of a pane's bar closes it and leaves the other document on a screen of its
  own, at the page you were on. **Close the original** leaves the transcription; **Close the transcription** leaves the
  original. The back arrow at the top left, or Esc, goes back to the project.
- **Opening something else.** A citation or link to one of these two documents moves the panes to its page. One to any
  other document leaves the side-by-side view and shows that document alone.

#### How the two panes share the window

- **The divider.** Neither pane goes narrower than 330 pixels.
- **A pane's bar.** A pane takes one row when it is wide enough (about 540 pixels, 620 when it has a list of
  transcriptions), and two otherwise: the name and the menu on the first, the page and zoom buttons on the second.
- **The details panel.** It starts hidden in a window narrower than 1,400 pixels, opens when you highlight or write
  something, and in a window narrower than 1,000 pixels it opens over the panes instead of beside them.
- **A narrow window.** Where two panes cannot fit (under 640 pixels wide) the screen says **This window is too narrow
  for two documents** and offers **Close the original** and **Close the transcription**; widening the window brings the
  panes back.

### Any two documents side by side

To read a document against another one, or two places in one document at once, press the columns button at the top
of the document screen (**Side by side…**). The dialog sketches the two panes. Choose **This document, twice**, or
type part of another file's name, title or folder under **Another document** and press **Show side by side** (or Enter
once the file is chosen). A file nobody has opened yet is read first. If it cannot be opened (it is no longer in its
folder, say), the dialog says why under the box and stays open. The document you were reading is on the left, at the
page you were on.

The screen is the one described above for a transcription, with these differences:

- **The title** reads **Side by side**, and each pane's bar shows its document's title or file name; its **i** shows the
  file name, hash and length. One document shown twice is named once, in the title, and its bars show only where each
  pane is. A document in sections (a text or Word document, a workbook, an email) has no page buttons; its bar says
  where the pane is ("section 3 of 15"), which tells two places in one document apart.
- **Each pane scrolls on its own.** **Link scrolling** starts off; press it to keep the two level, page for page, or
  by how far through each you are when their page counts differ.
- **Opening a page of either document** (from a highlight, a citation or a link in its panel) moves that pane only,
  and moves it there again if you have scrolled away since. A link to any other document leaves the side-by-side view.
- **Side by side…** in a pane's **⋯** menu puts that pane's document on the left and lets you choose the other again.

A [linked passage](04-highlights.md#linked-passages) opens this way too: the columns button beside a link shows the two
passages, each in its pane at its page or section.

### Text and Word documents

A text document (plain text, Word .docx or .doc, source code, a transcript) is shown as its text, in numbered sections
of about 3,000 characters: the sections the app stores and checks quotes against. Select words to highlight them or
quote them in a finding, as on a PDF page; the panel lists each by section ("section 3"). Only the words are shown,
not Word formatting (fonts, tables, pictures). There is no area highlight, since there is no fixed page to draw a box
on.

### Spreadsheets

A spreadsheet (Excel or OpenDocument) is shown sheet by sheet, each as a grid the width of the screen. A wide sheet
scrolls sideways; the line naming the sheet and what it keeps hidden, the column letters and the row numbers stay in
view as you scroll. Under the grid are the sheet's formulas and comments, and for an .xls its hyperlinks, data
validation, text boxes and the rest of what the file holds (see
[chapter 14](14-file-types.md#what-else-an-xls-gives)); a cell named there is a button that goes to the cell. Select
words in one cell or across several to highlight them or quote them in a finding, as in a text document; the app
records which cells they are in. See [chapter 14](14-file-types.md#spreadsheets) for how values, dates, comments and
hidden rows are read.

![A workbook on the document screen: the sheet as a grid, one cell outlined and shown in full, its address above the sheet beside the Wrap text button](../screens/viewer-sheet.png)

- **Cells are on one line each**, cut short with "…" where they are long, and numbers are set to the right as Excel
  sets them. Press **Wrap text** to show every cell in full; the choice is remembered on this computer. A cell with
  a highlight or a quoted passage in it is always shown in full.
- **Click a cell** to outline it, show it in full and see its address above the sheet, written as a citation writes
  it (`'Bank 2023'!C14`), with its formula beside it if it has one.
- **Click a citation or a highlight in the panel** to bring its cells into view, outlined, with their address above
  the sheet. A quoted passage is marked in the cells its citation names, so a figure that occurs many times in a
  sheet is marked where it was quoted.
- **A corner is turned down** on a cell with more behind it: at the top left for a formula, at the top right for a
  comment. Hover over the cell to read it, or click a cell's address in the lists under the grid to go to it.
- **A hidden row or column** is shown like the rest, its number or letter hatched.

### Email

An email is shown as its messages: the email's own message first, with its sender's initials, its headers set out
(the sender and subject bold, the date and recipients beneath) and its attachments under it as buttons that open each
one. The messages it quotes or forwards follow, each on a card of its own, indented by how deeply it is quoted and
labeled as rebuilt from the email's text. A line above sums up the thread: how many messages, who wrote them, how many
attachments. A mailbox shows one message a page. Select words anywhere, across messages too, to highlight them or
quote them in a finding, as in a text document. See [chapter 14](14-file-types.md#email).

### Frozen copies of text documents

When a fixed page is wanted, the assistant can freeze a text document into an unchanging PDF of its text: a frozen
copy.

- A frozen copy is recorded as evidence with its own fingerprint (see [Copies the app makes](#copies-the-app-makes)),
  but what it shows is the original's text, which stays the evidence you cite. Its first page names the source file
  and its fingerprint, and says the copy shows the text only.
- **A Markdown file (`.md`)**, such as a document the assistant saved, is frozen rendered for reading: headings,
  lists, tables and emphasis laid out without the `#` and `|` marks, and pictures shown by their description only.
  The first page says so. Highlight the words as they read on the copy; a quote that includes Markdown marks will not
  be found.
- **Comments on the frozen copy belong to the original too**, and are listed there with where the same words are
  ("section 3 here · page 2 of the copy"). The Files tab counts them on both. Opening or marking the copy is logged as
  an access to the original.

Copies frozen before text documents could be highlighted directly are still listed and open as before (**Open the
frozen copy** at the top of the original).

### Linked files

**Link** records how this file relates to another in the project, as a sentence: "this file _relation_ the other
file".

1. Under **This file…**, give the relation in a few words: "replies to", "is attached to", "is a later version of".
   Common wordings are suggested; any wording of at least 3 characters is accepted.
2. Under **The other file**, type part of its name, title or folder and choose it. Any file in the project's folders
   can be chosen, even one nobody has opened or labeled.
3. Under **Grounds (optional)**, say why. The grounds are shown with the link.

The link is listed on both files, each naming the other, marked with two joined rings, with who made it and when;
the assistant's links look the same. Click the other file's name to open it; the link you came by is briefly marked
there. Links also appear on the **Graph** view (see
[Organizing files](#organizing-files-labels-links-and-a-timeline)).
**Remove link** takes one away, with **Undo** on the notice that says so for a few seconds. Making and removing links
are written to the audit log with your name. A frozen copy shares the links of its original. Nothing is written to
either file.

A file is also linked to every file it **mentions**. When you type **@** and choose another document in a highlight's
comment, a reply, a note on a captured frame or a finding, the file that text is written on is linked to the file you
mentioned, with no step of your own. For a finding, the files are those it quotes, or the one it is about as a whole;
a finding you have rejected does not count. These links are worked out from the text each time, not recorded: they
are not written to the audit log, and they are not labels. A mention of a frozen copy or text version counts as a
mention of its original, a part of a file counts as a file of its own, and a mention of the file the text is on
counts for nothing.

On the file that writes it, a mention link reads "This file **mentions** _the other file_"; on
the file mentioned, "This file **is mentioned by** _the other file_". Under it is each place the mention is written
("A highlight on page 3", "A reply on page 3", "A finding about the whole document"); click one to open that
document at the page. It has no **Remove link**, and says "Edit the comment or finding to remove it." Edit or delete
the comment, reply or finding and the link goes at once, without leaving the screen. If a stated link joins the same
two files, both are listed. A file that has only mention links is not given labels by them: "Not linked to any
other file yet." is shown only when it has neither kind.

A plain-text file the app found to be a copy of another file is linked to it as well: "This file **is a text copy
of** _the other file_", with the grounds "Same name; its text matches (_n_% alike)." and "Found by the app". Like a
mention link, it is worked out each time, not recorded, and has no **Remove link**; it is not drawn on the **Graph**
view. See [Text copies in your folders](#text-copies-in-your-folders).

![The document screen's side panel: under Linked files, a brief that refers to a trial transcript, with the grounds for the link](../screens/linked-files.png)

### Findings from a document

- **About selected words:** select words on the page and press **Add a finding**. It quotes them (at least 8
  characters), and the app checks the quote against the stored page on save, as for any quote.
- **About the whole document:** press **Add** beside Findings. It quotes nothing, so it is saved as a note tied to
  the document, listed here and on the Findings tab as "About" that file.

Both carry your name and start as confirmed, like any finding you write.

Each finding listed there shows where it quotes and its status. A **proposed** one has **Reject** and **Confirm**, as
on the Findings tab; a finding quoted on two pages is listed twice, and deciding either decides both. A confirmed or
rejected one has **Edit** and **Delete** (see [Changing or deleting a finding](05-findings.md#changing-or-deleting-a-finding)).
Viewers see the status only.

### The chronology beside a document

Under **Chronology** in the panel are the facts that quote this document, each with its date, status and quoted
words; click one to go to its page. To add one, select the words that show the event and press **Add to chronology**
(see [Chronology](06-chronology.md)).

### Reviewing a video

A video opens in a player on the document screen, where you can capture frames from it, comment on them and pin
numbered notes to them. This is for your own review; the assistant need not have looked at the video.

1. Play or scrub to the moment that matters and pause.
2. Press **Capture this frame**. The picture is kept with its time in the video and listed under **Captured frames**
   in the panel with its own fingerprint.
3. Press **Comment** under the frame to write its comment. Type **@** to mention a person or a document.
   Teammates reply and the thread is resolved as for a highlight (see
   [Highlighting and commenting](04-highlights.md#highlighting-and-commenting)).
4. To point at something, open the frame (click its small picture) and click the spot. A numbered note appears;
   write what it marks in the panel.
   - Click a note's number on the picture to go to its text; the note you are reading or writing is marked on the
     picture.
   - To tell notes apart, click a note's number in the panel and pick one of seven colors; new notes are yellow.
   - The frame's small picture in the panel shows its notes. **Back to the video** returns to where you paused.

![A frame captured from a video, with two numbered notes on the picture and a comment in the panel](../screens/video-frames.png)

Click a frame's time to jump the video there. A video with a speech transcript shows it under the player, with
subtitles over the picture; see [A recording with its transcript](#a-recording-with-its-transcript).

A captured frame is a document of its own, listed on the Files tab under its video with its own fingerprint and
moment (see [Copies the app makes](#copies-the-app-makes)). Capturing, commenting and removing are written to the
audit log. Removing a frame takes it off the list; the log still says it was captured and what was written, and the
picture stays on record. In a shared project teammates see your frames, comments and notes.

The built-in player plays MP4, MOV and WebM in the common encodings. A video it cannot play is still fingerprinted
and recorded. You can add a finding about a video as a whole, but not quote a frame in one: there are no words to
check.

### Exporting a document's comments

**Export…** at the top of the document screen asks which kind of file you want, a PDF or a Word document. The PDF is
the document with its comments:

- **For a PDF,** the original's pages come first, each highlight drawn in place and numbered, nothing else changed.
  Over each mark is a real PDF annotation, the standard kind: a PDF reader such as Adobe Acrobat opens its comment
  in the comments pane and lists the replies under it, with who wrote each and when. An area is a square annotation
  and a point a note beside its pin. The marks themselves are part of the page, so they show and print in any
  reader, and stay where they are if someone changes or removes a comment in their own PDF reader.
  If the original cannot be edited (damaged, or locked against changes), it is left out and the export says so.
  A scan read by text recognition goes out searchable: the words read are laid over its pages as hidden text (see
  [A searchable PDF of a scan](#a-searchable-pdf-of-a-scan)), and the export says so on its first page of comments.
- **Then the comments and findings:** the document's details and fingerprint; each highlight in page order with its
  number, color, quoted words (or a picture of a highlighted area), comment, author and time, replies and whether it
  was resolved; and the findings that quote the document.

Other documents export the comments and findings alone.

The **Word document** holds the comments and findings alone, for any kind of document: the same list as the PDF's
last pages, with the document's fingerprint, the pictures of highlighted areas, and a line at the foot of each page
with its number. It is for editing and pasting from; the document's own pages are not in it, and making it does not
open the document.

When the file is saved, the dialog shows its fingerprint with a **Copy** button, and **Show in folder**. The audit
log records each export, the kind of file, and whether the original was included.

To export one session with the assistant, see [chapter 2](02-projects-and-sessions.md#exporting-a-session).

### Opening a document in its own window

Click the **open in a new window** icon (a square with an arrow) next to the file name, at the top of the document
screen or in the **Files** list. The document opens in a separate window (at your current page, from the document
screen) to keep beside the project or on another screen. Everything works as in the main window: highlights,
comments and findings made there appear in the project straight away. Close it with the window's close button, or
Esc.

## Files that hold several documents

A single PDF often holds many documents: a volume of court exhibits has a cover, separator pages and each exhibit in
turn. CiteSeal can find where each one seems to start and end, and, once you have checked and corrected that, split
the file into **documents** of their own (a **part** of the file) that can be labeled, linked, cited and searched one
by one.

### The prompt

When you open an original PDF whose text shows that it holds more than one document, the panel says **This file looks
like it holds 13 documents.** (with the number found) and offers **Review**. For a file the app did not notice, press
**Actions › Split into documents…**; it is offered on any original PDF. Viewers, who cannot change the
project, see neither. Once documents have been split from a file, the panel lists them under **Documents in this file**
("3 documents were split from this file."); each name opens that document.

### The review

**Review** and **Split into documents…** open a window where you check, correct and approve the documents the app
proposes. It first says it is looking for the documents. It reads the file's text if that has not been read yet, as
opening it does, and says so, **Reading the pages of … with text recognition**, with how many are read; then it lists
every document it proposes, in page order. The count of pages and documents stays at the top as the list scrolls, and
the button stays at the bottom: it says how many documents it will make, for example **Split into 7 documents**.
Nothing is split until you press it. If the file cannot be split, the window says why (it is not a PDF, it is a copy
the app made, it is protected with a password, or it cannot be read) and offers only **Close**.

![The review window for a scanned volume: a picture of each part's first page, its pages and title, and the documents already split marked as such](../screens/split-review.png)

Each proposed document is a card with:

- **its pages**, for example **Pages 3–5** or **Page 161**;
- **its title**, which you can change. The app takes it from an exhibit stamp, a bookmark or the first lines of the
  page (for example "State's Exhibit 302"); a document with nothing to name it is titled by its pages, such as "Pages
  168–169". A title cannot be empty; two documents may have the same title;
- **a picture of its first page**, beside the title, so you can check the title against the page itself, a handwritten
  exhibit number on a stamp, say. Press the picture to read the page larger inside the window, and press it again to
  make it smaller. Pictures are drawn as the cards come into view. The picture is drawn from the file as it is, not from
  the text read;
- **what a model read**, once you have asked for it (see [Having a model read the titles](#having-a-model-read-the-titles)):
  a line under the title, **The model reads: State's Exhibit 302**, with **Use**;
- **its first words**: the opening of its first page, as the app read it, so you can tell it from the next (two lines at
  most; hold the pointer over them for the whole);
- **why it is proposed**: the app's reasons in plain sentences, such as "Page 3 carries the
  stamp "State's Exhibit 302"" or "The PDF has a bookmark "Exhibit 12" at page 40", and a reminder to check the number
  against the page when it was read by text recognition;
- **not sure**, on a document the app found on little evidence. Check its first page before you keep it.

A run of pages that holds no document, only the running line the file carries on each page (withheld pages, blank
pages, filler), is shown as **No document found on these pages** and is left out unless you press **Include**.

On each card you can:

- **Leave out** a document you do not want (and **Put back** to change your mind). A document left out is not made.
  Its pages stay in the file;
- **Merge with next**, to make the document and the one after it a single document;
- **Split at a page…**, to start a new document partway through. Type the page that starts the new document, which can
  be any page after the card's first, up to its last, and press **Split here**. The first part keeps the title; the
  new one is titled by its pages, such as "Pages 168–169", until you rename it. Use this where the app missed a
  document inside a longer one.

- **Check each page for a sticker (4 pictures)**, on a document of more than one page that is in, to have a model look
  at every one of its pages for an exhibit sticker (see below). The button says how many pictures will be sent; it
  is not shown once every page has been read.

The window opens with the cursor in the first title the app is not sure of, at its end, for adding a number to a title.
In a title, **Enter** moves to the next title, and after the last, to the button at the bottom.

#### Having a model read the titles

Text recognition often misreads a handwritten sticker number. **Have a model read the titles**, above the list, sends
a picture of the first page of each document that is in (not those left out, nor those already split) to a model that
reads pictures. It asks the model for the exhibit label exactly as it is stamped or written, "State's Exhibit 302",
or nothing where the page shows none.

A window first asks you to choose the model, as **Transcribe…** does: each provider with its models, only among
models that read pictures or are not checked yet. The window says where the pictures go (**Page pictures go to Qwen
Token Plan · qwen3.8-flash**, with whether that is a private or public provider) and how many go (**2 page pictures
will be sent to …**), and sends nothing until you press **Send 2 pictures**. It shows each page as it is read
(**Reading page 164… 3 of 9**) and **Stop** keeps the pages already read. A page that cannot be read (it has no
picture, or the model gave no usable answer) is reported and does not lose the others; if the model cannot be reached
or refuses, the window shows the provider's own sentence and nothing is lost.

What the model read is only a suggestion. Under each title the card says **The model reads: State's Exhibit 302** with
**Use**, which puts it in the title; **The model reads the same: …** where it agrees with the title already there; **The
model sees no exhibit label on the first page.**; or why the page could not be read. Nothing replaces a title until you
press **Use**. **Use all (3)**, which appears when there is something to use and says how many titles it would
change, does it for every title at once, except a title you typed yourself, which it never writes over.

A title you took from the model makes the document yours as well as the model's: it is recorded as drawn by a person,
and the audit log's entry for the split says the title was read from the first page by that model and accepted by a
person. Typing in the title afterward makes it your own again. Every picture sent is its own entry in the audit log,
as for a transcript.

**Check each page for a sticker** sends every page of one document the same way (the window says how many, and not the
pages already read), for a document in which the app missed that a second exhibit starts. Where a page carries a label
different from the page before it and from the title, the card says **Page 167 looks like the start of State's Exhibit
309.** with **Split here**, which starts a document there, titled with that label. A label that repeats, in different
capitals or spacing, is the same document going on and is not offered. It is a separate button for each document, rather
than part of reading the titles, so a long run of pages is never sent without you choosing it; a run of pages with no
document found is not sent unless you put it in.

Merging and splitting keep the pages side by side: documents can never overlap, and none can reach past the file's last
page. A card marked **changed** differs from what the app proposed in its pages or title.

A document made before is shown as **already split**, with the name it was given and **Open**; it is not made again.
This holds when you opened the review again after splitting a run of pages your own way: a proposed part that you cut
into smaller documents is listed as those documents, and any pages of it that no document was made from stay as parts
of their own.

The page CiteSeal adds to the end of an exported PDF is never part of a document. **Split into documents** makes every
document that is in, shows that it is working, then closes and lists them in the panel. If the app refuses (for
example because a document overlaps one made earlier), the window stays open and says why in a sentence, so you can
change it and press the button again. **Cancel**, **Close** and Esc leave everything as it was.

### What a part is

A part is a new PDF of just those pages of the file, copied as they are. It is recorded as evidence with its own
fingerprint, listed under the file in page order, and saved in the `_CiteSeal` folder beside the originals (see
[Copies the app makes](#copies-the-app-makes)). Its page numbers start at 1: page 1 of "State's Exhibit 302" is page 3
of the file.

![A part's own screen: its header says which pages of the file it is, and the panel says it is pages 3–5 of the file](../screens/part-document.png)

A part is a document like any other. It can be labeled, linked, highlighted, cited in findings and the chronology,
and searched by itself. Its page navigator shows both numbers (**1 of 3 (page 3 of the file)**), and the panel says
which file it is part of, with a link that opens the file at the part's first page. **Open the file** at the top opens
the file at the page you are on.

A highlight made on a part is also a highlight on the file: it is drawn on the right page of the file and listed in
its panel, marked "Marked on State's Exhibit 302, page 1" with a link to the part. It can be changed or removed from
either place. When you export a part's comments, the report says which pages of which file it is.

The audit log records each part made, with its pages and title and who drew its boundaries (see
[chapter 12](12-audit-evidence-and-export.md#audit-log)).

**How its text is read and kept.** If a part's copy in the `_CiteSeal` folder is ever missing, the app makes it again
exactly from the file.

A part is **not read again**: its text, the words on its scanned pages and its tables are the file's own reading of
those pages, so you never wait for OCR on a part. It follows the file: when the file is read again, with
**Read again with text recognition** or after the app began reading scans differently, its parts show the new words.
A highlight or finding on a part quotes the words it was made with. When those words change, it is treated as any
highlight is on a file read again (see [chapter 15](15-limits-and-troubleshooting.md#troubleshooting)).

The app keeps a copy of the reading beside each part, and makes it again whenever the file is read. A part shows the
file's reading while that is kept on this computer. Otherwise (the file is not kept, which is the usual case when
copies are not kept, or it is a part made on a teammate's computer) it opens at once from its own copy, so opening
three pages never waits for a reading of the whole file. Only a part with neither, one made on another computer and
never read here, reads its file the first time.

### The assistant

Ask the assistant to find the documents in a file and it proposes them in the session, with its reasons. It splits the
file only after you agree: it puts the exact documents (their pages and titles) to you as a choice, **Split into N
documents** followed by a short code that stands for those exact pages and titles, and goes ahead only when you pick
it. If it changes a page or a title, it asks you again. Parts it made are recorded as proposed by the assistant and
confirmed by you.

For a question such as "which documents does this file hold, and where does each begin?" the assistant looks for the
documents first, rather than reading the file page by page. It then looks at the first page of each document it
found, to check the stamp numbers, and says which titles it checked against the picture and which it did not.

### What to check

The documents are found from the text that was read, not from how a page looks. Exhibit numbers on stickers are often
handwritten, and text recognition reads them wrongly (302 as 202) or not at all, which leaves a title such as "State's
Exhibit". Look at each part's first page before you rely on its title, and rename it in the review (or afterward, with
**Edit** on its own screen). The app can also miss a document inside a longer one: use **Split at a page…**.

Only an original PDF that is not protected with a password can be split. Files attached inside a PDF (a spreadsheet
or an email embedded in it) are named in the review, for instance "2 files are attached inside this PDF: costs.xlsx,
note.msg. They are not split out here.", and the assistant is told of them too, but they are not unpacked as
documents. See [chapter 15](15-limits-and-troubleshooting.md) for the limits.

## Copies the app makes

The app makes copies of documents: frozen copies, OCR text versions, formatted transcripts, speech transcripts,
captured video frames, attachments unpacked from an email, the documents split from a PDF (see
[Files that hold several documents](#files-that-hold-several-documents)), and the files unpacked from a ZIP archive
(see [chapter 14](14-file-types.md#zip-archives)). Each copy is recorded as evidence with its own fingerprint and
listed under the original with a "↳". This section says where each kind is kept, how it is named, how far to trust
it, and how to [delete one that came out wrong](#deleting-a-transcript-or-text-version). It also covers
[text copies that came with your folders](#text-copies-in-your-folders) and saving a scan as
[a searchable PDF](#a-searchable-pdf-of-a-scan).

Most copies cannot be made again exactly, so each is kept on the computer that made it, whatever the sealed-copy
setting says. For a document in Dropbox or OneDrive, the copy is also saved in the app's `_CiteSeal` folder beside the
original, where teammates' apps open the same copy. For a document in a folder on one computer, a teammate who needs a
copy makes their own. A file unpacked from a ZIP archive is the exception: it is not saved in `_CiteSeal`, because the
archive is already beside the originals, and each computer unpacks it from there, checked against its fingerprint.
Like a document split from a PDF, it is a document of its own, with its own labels and links, and it can be a row of a
review table.

### Text copies in your folders

A folder of scans sometimes comes with a plain-text copy of each one, made by someone else's text recognition: a
`.txt` file of the same name beside it, or in a folder that mirrors the others (`text/04_court_record/dassey/Brendan
Dassey Criminal Complaint.txt` for `04_court_record/dassey/Brendan Dassey Criminal Complaint.pdf`). These are files
of yours, not copies the app made, but the app recognizes them, so a folder of 117 documents does not read as 236
unrelated files.

![The Files tab filtered to the DNA trial exhibits: under each PDF, the folder's own .txt copy, which reads "Text copy of Steven Avery Trial Exhibit 311.pdf · same name; its text matches (95% alike)"](../screens/text-copies.png)

A `.txt` file is taken for a copy of another file only when both of these are so:

- **The name matches.** It has the other file's name with `.txt` in place of the extension, in the same folder or in a
  folder that is the other's with folders added at one place (`text/` in front, for example). Case does not count.
- **The words agree.** Both files have been read, they are of comparable length, and either they share most runs of
  words, as files listed under **Versions of one another** in the automated checks do, or nearly all of the shorter
  one's words (70% of its different words or more) are in the other. Two readings of the same scan by different
  recognizers break runs of words (a line number in the margin, a misread letter) but keep the words.

When two files of the same name agree with the copy equally well, it is left unpaired. A copy whose text has not been
read yet is not paired; it is once the app reads it, for example when the folder is added or searched. Nothing is
hidden: a text copy stays a file of the project, listed, searched, labeled and opened like any other.

What the app does with a text copy:

- **Files tab:** it is listed under its original, marked "↳" and "Text copy of _the file_ · same name; its text
  matches (_n_% alike)", and the count above the list gives files and text copies apart. If a filter leaves out the
  original but not the copy, the copy is listed on its own line.
- **Document screen:** under [Linked files](#linked-files), each names the other: "This file **is a text copy of**
  _the original_" on the copy, and "_The copy_ **is a text copy of** this file" on the original.
- **The assistant:** when it lists a folder or searches, a text copy is marked with the file it is a copy of, and the
  original with its copy, and the assistant is told to quote and cite the original and read the copy only to compare.
  A text copy can differ from the original: it is someone else's reading, often with misread digits in dates and
  numbers.
- **Automated checks:** a text copy is not listed under **Versions of one another** beside its original: it is a
  reading of the same document, not a draft of it (see [chapter 11](11-automated-checks.md)).

The pairing is worked out from the files each time. It is not written to the audit log, and it goes on its own if
either file changes so that their words no longer agree.

### Text versions of documents read by OCR

When a document is read by OCR, the app also saves the result as a plain-text file, recording which document and
recognizer it came from. It is kept as evidence, but **not shown**: it is not listed on the Files tab or the Sources
tab, not offered beside the original, and not found by Cmd+K (Ctrl+K on Windows and Linux). You read the scan itself,
or a formatted transcript.

Behind the scenes it is the document's text: word search and search by meaning read it, the assistant reads it, and
every quote from the scan is checked against it and keeps the **read by OCR** label. A finding is recorded on the
original, never on the text version (see [chapter 5](05-findings.md#findings-are-made-on-the-original)). A text
version that read the scan badly is replaced with **Read again with text recognition** on the original.

Once a document has a text version, that version is its reading. The app never reads the document by OCR again on its
own: not when it is opened again, not after its downloaded copy was let go (as it is a few seconds after its last
screen is closed, unless sealed copies are kept), and not after the app starts reading scans differently. The text
version is fetched from the project's folder and the document opens with it. Only **Read again with text recognition**
reads the pages again.

**How it is kept.** A citation made in an earlier version of the app that points at a text version still opens it,
alone. Opening it is always recorded against the original too, so the original's entries in the audit log include
every use of its text version.

A page whose own text was set aside in favor of OCR's reading has that text written under it in the text version, with
the reason (see [chapter 14](14-file-types.md#which-pages-of-a-pdf-are-read-by-ocr)). A document read again after a
change in how the app reads scans, or read again and read differently, gets a second text version, kept beside the
first; the first stays on record and reads as the words it held.

With the text version the app keeps a second file: where each word sits on the scanned pages, and the tables found
there. For a document in Dropbox or OneDrive it is saved beside the text version in the `_CiteSeal` folder, named
after it with `.positions.json.gz` added, and it is checked against the fingerprint the text version's record gives
it, so a teammate's app takes it too. The document then opens from its text version with its words ready to select and
highlight, on every page. A text version made in an earlier version of the app has no such file; **Read again with
text recognition** adds it (when the reading comes out the same, the text version stays the same one). Until then, a
scanned page in view has its words found again for selecting and highlighting; its text stays the text version's.

### A searchable PDF of a scan

A scanned PDF leaves the app as a PDF that can be searched. Whenever you export a scan's comments, or save the scan
with **Actions › Save searchable PDF…**, the words text recognition read are laid over its pages as a hidden text
layer, the same way a "searchable PDF" is made. The pages still show the scan, exactly as before; the text is
invisible, but a reader (Adobe Acrobat, Preview, a browser) finds it with its own search, and you can select and copy
it where the picture shows the words. This is the same thing you see in the app, where a scan's words can be selected
on the page.

**Save searchable PDF…** is offered on an original PDF the recognizer has read, and on a part split from one, to
everyone who can open the document. It asks where to save, and suggests the document's name with `-searchable` added.

The searchable PDF is made when you ask, from the words already kept with the document's reading: nothing is read a
second time, and no second copy of the scan is stored in the app or in your Dropbox or OneDrive. The same original and
the same words make the same file, byte for byte, each time and on any computer. What the original says of itself in
its properties (the scanner or program that made it, and its dates) is kept; only its "producer", the program that
wrote the file, names CiteSeal. The audit log records each one saved, with its fingerprint and the original's.

The original is not changed and stays the document on record: its fingerprint, the audit log and every finding are
the original's. The searchable PDF has a fingerprint of its own, because it holds the added text.

The layer is the recognizer's reading, with its misreads: it carries the same **read by OCR** caution as any text the
recognizer read (see [chapter 14](14-file-types.md#text-read-by-ocr)). Check a name or a number against the picture
before relying on it.

### Formatted transcripts written by a model

A formatted transcript the assistant makes of a scan or photograph (see [chapter 14](14-file-types.md#formatted-transcripts))
is saved as a PDF named after the original, ending `.transcribed.pdf`, with the model's headings, lists and tables.
It is described as **Formatted transcript written by** the model. A last page, headed **About this
transcript**, records the original's fingerprint, the model and the time made; page 1 starts with the first page of
the original. (A transcript made earlier has those lines at the top of page 1 and keeps them there.) Each page of the
original is on one page of its own, under a small "page N of the original" line, with a note when that page was not
transcribed. Stamps, seals,
stickers, handwriting and signatures are drawn over the page where the model put them (see
[chapter 14](14-file-types.md#formatted-transcripts)). Older transcripts are Markdown files (plain text with simple
layout marks) ending `.transcript.md`.

It can be searched, quoted, highlighted and cited like any PDF, and words in a stamp or seal can be selected and
highlighted too. Its page numbers are the original's, with one more page at the end for the account of how it was
made (a page that does not fit even in small type runs onto a second sheet and says so; the last page then lists
it). It is a model's reading of the pages, not the document. The assistant is told to say when it quotes one; check
names, dates and amounts against the original before confirming a finding. **View
transcription** on the original shows it beside the pages it was written from.

### Speech transcripts

What the app writes out from a sound recording or a video's soundtrack (see
[chapter 14](14-file-types.md#speech-in-recordings-and-video)) is saved as a text file named after the original,
ending `.speech.txt`. It is described as **Speech written out by** the speech recognizer and where it ran: this computer or
your chosen provider. Its first lines record the original's fingerprint, the recognizer, the time made, the language
set, the recording's length and how much was too quiet to hold speech. Then comes one line per stretch of speech,
starting with its times.

It can be searched, quoted, highlighted and cited like any text document; a quote that includes a line's times shows
a reader where to listen. It is the speech recognizer's hearing, not the recording. The assistant is told to say when it
quotes one and give the time; listen to that moment before confirming a finding.

Making one on this computer sends nothing anywhere; making one with a provider sends it the parts of the recording
that hold sound. Reading it in a session sends it to the session's model like any document.

A speech transcript may come out differently on another computer, which is why it is kept like the app's other copies
(see [Copies the app makes](#copies-the-app-makes)).

#### A recording with its transcript

A video or sound recording with a speech transcript shows it under the player. From the transcript's own page,
**Open the recording** takes you there. A sound recording's screen is a video's without the picture: the player,
**Transcribe speech…**, then the transcript, or a note in its place until one is made.

- **Following along.** The line being said is marked and kept in view as it plays. Click a line to play from it. On
  the keyboard, Tab to the transcript, move between lines with the up and down arrows, and press Enter.
- **With a captured frame.** While a frame is open over the player, the transcript marks and scrolls to the line said
  at that moment. **Back to the video** returns it to the player's position.
- **Subtitles.** A video shows each line over the picture as it is said. **Hide subtitles** under the player turns
  them off, remembered on this computer. Subtitles are the recognizer's hearing, shown at the transcript's times; they
  are not part of the video or of a captured frame.
- **Highlighting and quoting.** Select words in the transcript and pick a color, **Add a finding** or **Add to
  chronology**, as on any text document. The item is recorded against the transcript and checked against its words.
  The panel lists it with the time the words were said, for example "0:42 in the transcript"; click it to take the
  recording to that moment.
- **How exact the time is.** It is the time of the line the quote starts on, to the second, so a quote mid-way
  through a long line goes to the line's start. A selection over several lines includes the times at the start of
  the later ones.
- **Coming back to it.** Elsewhere in the project, clicking the document name on a finding, fact or highlight that
  quotes a speech transcript opens the recording at that moment, with the transcript beside it. **Open the
  transcript** above the transcript shows it as a document of its own.

When a recording has several speech transcripts, the newest is shown; the others open from the Files tab. A
transcript not on this computer is not shown beside the recording. Opening a recording this way is logged as opening
both the recording and its transcript.

### Deleting a transcript or text version

A formatted transcript, a speech transcript or an OCR text version that came out wrong (blank or garbled pages, the
wrong document, a model or recognizer that read the scan badly) can be deleted, so that it is not quoted or searched
and a better one can take its place. Either:

- on the **Files** tab, point at its row under the original and press the trash can beside its name (a text version
  is not listed there; read the original again instead); or
- open it, and under **This transcript** (or **This text version**) in the details beside it press **Delete this
  transcript…**. Beside its original, its pane closes and the original stays; on its own, the original opens.

Then confirm with **Delete transcript** (or **Delete text version**).

- **Findings on it go with it.** A finding that quotes it, or is about it, is deleted with it, whatever its status;
  on its own screen the dialog says how many. Each is kept whole in the audit log, in a **Finding deleted** entry.
  New findings are never made on a formatted transcript or text version (see
  [chapter 5](05-findings.md#findings-are-made-on-the-original)), so these are findings made before that rule, or on
  a speech transcript.
- **Other work holds it.** While a chronology fact, a person in Who's who or a review table answer that cites it is
  not rejected, or a highlight is on it, it is not deleted, and the app says what cites it. Reject those, or remove
  the highlights, and delete it then.
- **What goes:** the copy, from Files, from search (by words and by meaning) and from what the assistant can read,
  and its file on this computer. In a shared project it goes from every member's list. A copy already saved beside
  the original in its folder stays there.
- **A text version is the original's reading,** so that reading goes too: the original is read again by text
  recognition the next time it is opened or searched, which makes a new text version, and until then its pages are
  not in word search. To read it again at once, use **Read again with text recognition**.
- **What stays:** the original, unchanged, and the audit log's record of the copy: the entry made when it was made,
  and a **Transcript or text version deleted** entry with who deleted it, its name and SHA-256, the model or
  recognizer that made it and the original it was made from. It cannot be undone; make a new one from the original.
- Viewers cannot delete them ([roles](10-teams.md#roles)).
