# 3. Files

The **Files** tab lists and searches every file in the project's folders, opened or not. Any document, from there or from a citation, opens on its own screen: read it page by page, mark it up, and see what has been found in it.

## Organizing files: labels, links and a timeline

Ask the assistant to organize the project, for example: "Give every file a title, a category, its language and the
date it was written, and link the files that belong together." The **Files** tab then has three views, chosen with
the icon buttons at the top right:

![The timeline, ordered by the date each document carries](../screens/timeline.png)

- **List:** every file in the project's folders, labeled files first, with title, category, tags and date where it
  has them. Under each file are the copies the app made from it (recognized text, transcripts the model wrote of
  scans, frozen PDFs, captured frames).
  - **Labeling:** edit any file's category, tags and date here. Type a tag in **+ tag** and press Enter, or separate
    several with commas. Existing tags are suggested as you type; a tag the file already has is pointed out, not
    added twice.
  - **Narrowing:** use the filter box (it matches name, title, category or tag), the **Tags** menu (files with any,
    or all, of the chosen tags), or **Filters** (categories, a range of dates written, and whether a file is labeled,
    has a date or has tags). A date range leaves out files with no date. The filters share a line with the view
    buttons and a count of files shown; **Clear filters** shows them all.
  - A note above the list names any folder this computer cannot read (no account connected for it). Very large
    projects list the first 5,000 files.

  ![The Files list: every file in the project, with the text version the app made from D002.pdf listed under it](../screens/files-list.png)

- **Graph:** the files joined by their recorded relationships ("is a later version of", "is attached to", "replies
  to"), with a table below giving each link's grounds. The assistant records links when asked; you can add one from
  a file's review screen (see [Linked files](#linked-files)).
  - **Move around:** zoom by pinching on a trackpad or holding Cmd (Ctrl on Windows and Linux) and scrolling. Drag
    the background to move, or use **−**, **+** and **Fit**. A plain scroll moves the page, keeping the table in
    reach. On the keyboard, plus and minus zoom, the arrow keys move, and 0 shows everything.
  - **Rearrange:** drag a file, or drag a link to move the two files it joins; the others shift to make room. What
    you place stays put, marked with a ring. **Tidy up** lets everything return to where its links pull it.
  - **Focus:** select a file to see only its links. Double-click a file to go to its line in the list, or a link to
    its line, with its grounds, in the table.
  - The arrangement is kept on this computer only, not in the project; teammates arrange their own.
- **Timeline:** documents in the order they were **written**, by the date on or in each document, not when the file
  was created or copied. Each date says where it came from. The events the documents describe go in the
  [chronology](06-chronology.md).

![The graph: an amicus brief linked to the trial transcript it cites and the applicant file attached to it, and two exhibits joined by "replies to", with the grounds for each link below](../screens/graph.png)

A **title** says what a document is when its file name does not: "Reading Procedures, Class of 2018" for
`P001.pdf`. It appears beside the file name, which is never changed. The assistant can label a file from its name
alone, but is told to open it before stating its title (taken from the document's own heading), language, parties or
date. A date is only as good as its stated source.

Only files are labeled and linked; a folder labeled in an earlier version of the app is left out of the list and the
graph. Any file name on these views opens the file on the review screen (see [chapter 3](#the-file-review-screen)),
where you can also edit its labels and link it to another file.

Labels belong to the project, and nothing is written to the files or their storage. In a shared project, labels and
links are shared with its members.

## Searching every document

The **Search** view (the magnifying-glass button at the top right of the **Files** tab) puts its search box on the
line with the view buttons. The assistant has the same search as a tool. Before you search, the view offers the
project's most-used tags; press one to search for it. Results list, in order: findings and highlights whose words
match (not rejected findings), files whose tags match, then matches in the documents. When nothing matches, the view
says what was searched and suggests one word at a time, a word ending in `*`, or tags close to the words.

![Search results across trial transcripts and a brief](../screens/search.png)

How search works depends on where the documents are.

**Every document the app has read is searched word for word**, page by page, from its search index: files read by
the [automated checks](11-automated-checks.md), files in folders on this computer, and any document opened by you, a
colleague or the assistant. Type words that must all be on one page, or an exact phrase in "double quotes". A `*`
stands for any letters: `admi*` finds admission, admitted and admit. Results show the page and the words around the
match; click one to open the document at that page.

- **The index is kept in the app's database on this computer**, one entry per page, so a search looks words up
  rather than reading every document. It holds only the newest version read of each file and drops files gone from
  the folders. With **Keep a sealed copy** (Settings › Cloud storage) off, it is the one place the app keeps
  document content. **Delete the search text** under the results removes it; the next search or automated check
  rebuilds it.
- **Folders on this computer are read as you search.** The first search reads every file in them, up to 5,000,
  fingerprinting and recording each as evidence as if the assistant had opened it, and reading scans by text
  recognition (OCR). After that, a file is read again only if it has changed.
- **Cloud files are read by the automated checks.** **Download and check all files** on the Automated checks tab
  downloads every file in the project's Dropbox or OneDrive folders and indexes its words. Until then, a cloud file
  nobody has opened is not searched word for word.

**Folders in cloud storage** (Dropbox or OneDrive) are also searched by that service, inside the project's folder, so
files not yet downloaded can be found:

- These results are files only, with no page or snippet. The service decides what matches: file names, and contents
  where it indexes them. Dropbox searches inside documents only on some plans, and may not read scans or every file
  type.
- **The words you type are sent to the service.** The audit log records the search and which service received it.
- Each service returns up to 50 files; if there may be more, the results say so. Narrow the words.
- Clicking a result downloads, fingerprints and records the file as evidence. It is removed from this computer when
  no longer being read, unless **Keep a sealed copy** is on.

A project with both kinds of folder shows both kinds of result.

- **Not finding a word is not proof it is absent.** People use other words, OCR misreads, and a storage service
  searches only what it has indexed.

## The file review screen

Click a file's name anywhere in a project to open it here: on the **Files** tab (list, graph table and timeline),
under a finding's quote, or in a session's steps. Opening is recorded like any other access; a file nobody has opened
yet is acquired and fingerprinted first.

The page is on the left. The panel on the right shows the file's details, its linked files, findings, chronology
facts that quote it, and highlights. The button at the top right hides and shows the panel.

### File details

**Edit** sets the file's title, category, tags and date written, with that date's source: the same labels the Files
tab shows and the assistant sets. A frozen copy shares the labels of the document it was made from. Nothing is
written to the file.

**Transcribe…**, beside **Edit** on a scan, PDF or picture, has an AI model write the document out in the original's
layout, as a PDF saved beside it (see [Formatted transcripts](14-file-types.md#formatted-transcripts) in chapter 14).

### Moving between pages

A PDF of more than one page has a page navigator at the top, beside the zoom buttons, showing the page in view and
the total, for example **12 of 231**. **‹** and **›** go back or forward a page; or click the number, type a page and
press Enter.

### Text and Word documents

A text document (plain text, Word, source code, a transcript) is shown as its text, in numbered sections of about
3,000 characters: the sections the app stores and checks quotes against. Select words to highlight them or quote
them in a finding, as on a PDF page; the panel lists each by section ("section 3"). Only the words are shown, not
Word formatting (fonts, tables, pictures). There is no area highlight, since there is no fixed page to draw a box on.

### Frozen copies of text documents

Copies frozen before text documents could be highlighted directly are still listed and open as before (**Open the
frozen copy** at the top of the original). The assistant can still freeze a document into an unchanging PDF of its
text when a fixed page is wanted.

- The frozen copy is evidence in its own right, with its own fingerprint, listed under the original with a "↳".
- Its first page names the source file and its fingerprint, and says the copy shows the text only. **The original
  remains the evidence**; the copy is a working surface.
- **A Markdown file (`.md`)**, such as a document the assistant saved, is frozen rendered for reading: headings,
  lists, tables and emphasis laid out without the `#` and `|` marks, and pictures shown by their description only.
  The first page says so. Highlight the words as they read on the copy; a quote that includes Markdown marks will not
  be found.
- **Comments on the frozen copy belong to the original too**, and are listed there with where the same words are
  ("section 3 here · page 2 of the copy"). The Files tab counts them on both. Opening or marking the copy is logged as
  an access to the original.
- A frozen copy cannot be made again exactly, so it is always kept on the computer that made it, whatever the **Keep
  a sealed copy** setting (Settings › Cloud storage). Teammates see its record and comments, and can freeze their own
  copy to view the pages.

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
there. Links also appear on the **Graph** view (see [chapter 3](#organizing-files-labels-links-and-a-timeline)).
**Remove link** takes one away. Making and removing links are written to the audit log with your name. A frozen copy
shares the links of its original. Nothing is written to either file.

![The review screen's panel: under Linked files, a brief that refers to a trial transcript, with the grounds for the link](../screens/linked-files.png)

### Findings from a document

- **About selected words:** select words on the page and press **Add a finding**. It quotes them (at least 8
  characters), and the app checks the quote against the stored page on save, as for any quote.
- **About the whole document:** press **Add** beside Findings. It quotes nothing, so it is saved as a note tied to
  the document, listed here and on the Findings tab as "About" that file.

Both carry your name and start as confirmed, like any finding you write.

### The chronology beside a document

Under **Chronology** in the panel are the facts that quote this document, each with its date, status and quoted
words; click one to go to its page. To add one, select the words that show the event and press **Add to chronology**
(see [The chronology](06-chronology.md)).

### Reviewing a video

A video opens in a player on the review screen, for your own review; the AI assistant need not have looked at it.

1. Play or scrub to the moment that matters and pause.
2. Press **Capture this frame**. The picture is kept with its time in the video and listed under **Captured frames**
   in the panel with its own SHA-256.
3. Press **Comment** under the frame to write its **comment**. Type **@** to mention a person or a document.
   Colleagues reply and the thread is resolved as for a highlight (see
   [Highlighting and commenting](04-highlights.md#highlighting-and-commenting)).
4. To point at something, open the frame (click its small picture) and click the spot. A numbered note appears;
   write what it marks in the panel.
   - Click a note's number on the picture to go to its text; the note you are reading or writing is marked on the
     picture.
   - To tell points apart, click a note's number in the panel and pick one of seven colors; new points are yellow.
   - The frame's small picture in the panel shows its points. **Back to the video** returns to where you paused.

![A frame captured from a video, with two numbered notes on the picture and a comment in the panel](../screens/video-frames.png)

Click a frame's time to jump the video there. A video with a speech transcript shows it under the player, with
subtitles over the picture; see [A recording with its transcript](#a-recording-with-its-transcript).

A captured frame is a document of its own, listed on the Files tab under its video with its own SHA-256 and moment,
and always kept on this computer. Capturing, commenting and removing are written to the audit log. Removing a frame
takes it off the list; the log still says it was captured and what was written, and the picture stays on record. In
a shared project teammates see your frames, comments and notes.

The built-in player plays MP4, MOV and WebM in the common encodings. A video it cannot play is still fingerprinted
and recorded. You can add a finding about a video as a whole, but not quote a frame in one: there are no words to
check.

### Exporting a document's comments

**Export** at the top of the review screen saves a PDF of the document with its comments:

- **For a PDF,** the original's pages come first, each highlight drawn in place and numbered, nothing else changed.
  If the original cannot be edited (damaged, or locked against changes), it is left out and the export says so.
- **Then the comments and findings:** the document's details and fingerprint; each highlight in page order with its
  number, color, quoted words (or a picture of a highlighted area), comment, author and time, replies and whether it
  was resolved; and the findings that quote the document.

Other documents export the comments and findings alone. The audit log records each export and whether the original
was included.

To export one session with the assistant, see [chapter 2](02-projects-and-sessions.md#exporting-a-session).

### Opening a document in its own window

Click the **open in a new window** icon (a square with an arrow) next to the file name, at the top of the review
screen or in the **Files** list. The document opens in a separate window (at your current page, from the review
screen) to keep beside the project or on another screen. Everything works as in the main window: highlights,
comments and findings made there appear in the project straight away. Close it with the window's close button, or
Esc.

## Copies the app makes

Each copy below is evidence in its own right, with its own fingerprint, listed under the original with a "↳".

### Text versions of documents read by OCR

When a document is read by OCR, the app also saves the result as a plain-text file, recording which document and
recognizer it came from. It can be opened, searched and quoted like any document, and quotes from it keep the **read
by OCR** label. Opening it is always recorded against the original too, so the original's audit trail includes every
use of its text version.

### Formatted transcripts written by a model

A transcript the assistant makes of a scan or photograph (see [chapter 14](14-file-types.md#formatted-transcripts))
is saved as a PDF named after the original, ending `.transcribed.pdf`, with the model's headings, lists and tables.
It is described as **Formatted transcript written by** the model. Its first lines record the original's SHA-256, the
model and the time made. Each page of the original starts a new page headed "page N of the original", with a note
when that page was not transcribed. Older transcripts are Markdown files (plain text with simple layout marks)
ending `.transcript.md`.

It can be searched, quoted, highlighted and cited like any PDF. Its page numbers are its own: a long original page
can run onto two transcript pages. It is a model's reading of the pages, not the document. The assistant is told to
say when it quotes one; check names, dates and amounts against the original before confirming a finding.

Unlike an OCR text version, a transcript cannot be made again word for word, so it is always kept on the computer
that made it, whatever the **Keep a sealed copy** setting (Settings › Cloud storage). A teammate who needs one makes
their own.

### Speech transcripts

What the app writes out from a sound recording or a video's soundtrack (see
[chapter 14](14-file-types.md#speech-in-recordings-and-video)) is saved as a text file named after the original,
ending `.speech.txt`. It is described as **Speech written out by** the recognizer and where it ran: this computer or
your chosen model server. Its first lines record the original's SHA-256, the recognizer, the time made, the language
set, the recording's length and how much was too quiet to hold speech. Then comes one line per stretch of speech,
starting with its times.

It can be searched, quoted, highlighted and cited like any text document; a quote that includes a line's times shows
a reader where to listen. It is a recognizer's hearing, not the recording. The assistant is told to say when it
quotes one and give the time; listen to that moment before confirming a finding.

Making one on this computer sends nothing anywhere; making one on a model server sends it the parts of the recording
that hold sound. Reading it in a session sends it to the session's model like any document.

A speech transcript may come out differently on another computer, so it too is always kept on the computer that made
it, whatever **Keep a sealed copy** says. For a recording in Dropbox or OneDrive, it is also saved in the app's
`_CiteSeal` folder beside it, like the app's other copies, so teammates open the same transcript. For a recording in
a folder on one computer, a teammate who needs one makes their own.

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
