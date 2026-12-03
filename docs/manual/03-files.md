# 3. Files

The **Files** tab lists every file in the project's folders, whether or not anyone has opened it yet, and searches them. Any document, from there or from a citation, opens on its own screen: you read it page by page, mark it up, and see what has been found in it.

## Organizing files: labels, links and a timeline

Ask the assistant to organize the project, for example: "Give every file a title, a category, its language and the
date it was written, and link the files that belong together." The **Files** tab then shows three views, chosen
with the icon buttons at the top right:

![The timeline, ordered by the date each document carries](../screens/timeline.png)

- **List:** every file in the project's folders, with its title, category, tags and date where it has them, and
  under each file the copies the app made from it (recognized text, transcripts the model wrote of scans, frozen PDFs, captured frames). Labeled
  files come first. You can edit the category, tags and date of any file here, which labels it. Type a tag in **+ tag** and press
  Enter (or separate several with commas); the project's existing tags are suggested as you type, and a tag the file
  already has is pointed out rather than added twice. To narrow the list,
  type in the filter box (it matches name, title, category or tag), choose tags from the **Tags** menu (showing
  files with any of the chosen tags, or with all of them), or open **Filters** to choose categories, a range of
  dates written, and whether a file is labeled, has a date or has tags. Files with no date are left out while a
  date range is set. The filters sit on one line with the view buttons, with a count of the files shown; **Clear filters** shows
  them all again. A note above the list names any folder this computer cannot read (no account connected for it). Very large projects list the first 5,000 files.

  ![The Files list: every file in the project, with the text version the app made from D002.pdf listed under it](../screens/files-list.png)

- **Graph:** a map of the files joined by the relationships recorded between them ("is a later version of", "is
  attached to", "replies to"). The table below it gives the grounds for each link. The assistant records links
  when asked, and you can add one yourself from a file's review screen (see
  [Linked files](#linked-files) below).
  - **Move around:** pinch on a trackpad, or hold Cmd (Ctrl on Windows and Linux) and scroll, to zoom; drag the background to
    move; or use the **−**, **+** and **Fit** buttons. A plain scroll moves the page, so the table below stays in
    reach.
    With the keyboard: plus and minus zoom, the arrow keys move, and 0 shows everything.
  - **Rearrange:** drag a file to where it reads best, or drag a link to move the two files it joins. The other
    files shift to make room. What you place stays where you put it, marked with a ring; **Tidy up** lets
    everything go back to where its links pull it.
  - **Focus:** select a file to see only its links. Double-click a file to go to its line in the list, or
    double-click a link to go to its line in the table below, where its grounds are.
  - The arrangement is remembered on this computer only. It is a way of looking at the files, not part of the
    project, and teammates arrange their own.
- **Timeline:** documents in the order they were **written**, using the date on or in each document, not when its
  file was created or copied. Each date says where it came from. This orders the documents themselves; the events
  they describe go in the [chronology](06-chronology.md).

![The graph: an amicus brief linked to the trial transcript it cites and the applicant file attached to it, and two exhibits joined by "replies to", with the grounds for each link below](../screens/graph.png)

A **title** says what a document is when its file name does not: "Reading Procedures, Class of 2018" for
`P001.pdf`. The assistant is told to take it from the document's own heading, after opening the file. The file name
is never changed; the title appears beside it.

Only files are labeled and linked. A folder labeled in an earlier version of the app is left out of the list and the graph.

Every file name on these views opens the file on the review screen (see
[chapter 3](#the-file-review-screen)), where you can also edit its title and other
labels and link it to another file. So does the name of a document in a session's steps.

Labels belong to the project. Nothing is written to the files or to where they are stored. In a shared project,
labels and links are shared with the project's members.

The assistant can label a file from its name alone, but it is told to open a file before stating its title,
language, parties or date. Treat a date as only as good as its stated source.

## Searching every document

The **Files** tab has a **Search** view (the magnifying-glass button at the top right), and the assistant has the same search as a tool. The search box
sits on the same line as the view buttons. Before you search, the view offers the project's most-used tags; press
one to search for it. Results start with the findings and highlights whose words match (rejected findings are left out), then the files
whose tags match, then the matches in the documents. When nothing
matches, the view says what was searched and offers other searches to try: one word at a time, a word with a `*`
ending, or tags close to the words. How it works depends on where the documents are.

![Search results across trial transcripts and a brief](../screens/search.png)

**Every document the app has read is searched word for word**, page by page, from its search index: the files read
by the [automated checks](11-automated-checks.md), the files in folders on this computer, and
any document opened by you, a colleague or the assistant. Type words that must all be on the same page, or put an exact
phrase in "double quotes". A `*` in a word stands for any letters: `admi*` finds admission, admitted and admit. Results
show the page and the words around the match; click one to open the document at that page.

- **The index is kept in the app's database on this computer**, one entry per page, so a search looks words up instead
  of reading every document. Only the newest version read of each file is kept, and a file gone from the folders is
  dropped. This is the one place the app keeps document content when **Keep a sealed copy** (Settings › Cloud
  storage) is off. **Delete the search text** under the results removes it; the next search, or the next automated
  check, rebuilds it.
- **Folders on this computer are read as you search.** The first search reads every file in them, up to the first
  5,000; each is fingerprinted and recorded as evidence, the same as if the assistant had opened it, and scans are read
  by text recognition (OCR). After that, a file is read again only if it has changed.
- **Cloud files are read by the automated checks.** Press **Download and check all files** on the Automated checks
  tab to download every file in the project's Dropbox or OneDrive folders and add its words to the index. Until then,
  a cloud file nobody has opened is not searched word for word.

**Folders in cloud storage** (Dropbox or OneDrive) are also searched by that service, inside the project's folder, so
files not yet downloaded can still be found:

- Those results are a list of files, with no page and no snippet. The service decides what matches: file names, and
  file contents where it indexes them. Dropbox searches inside documents only on some plans, and may not read scans or
  every file type.
- **The words you type are sent to the service.** The audit log records the search and which service received it.
- Each service returns up to 50 files. If there may be more, the results say so; narrow the words.
- Click a result to open it: the file is then downloaded, fingerprinted and recorded as evidence, and removed from this
  computer again when it is no longer being read, unless **Keep a sealed copy** is on.

A project with both kinds of folder shows both kinds of result.

- **Not finding a word is not proof it is absent.** People use other words, OCR misreads, and a storage service
  searches only what it has indexed.

## The file review screen

Click a file's name anywhere in a project to open it on the review screen: on the **Files** tab (list, graph table
and timeline), under a finding's quote, or in a session's steps. Opening it is recorded like
any other access. A file nobody has opened yet is acquired and fingerprinted first.

The page is on the left. The panel on the right has five parts: the file's details, the files it is linked to,
findings, the facts in the chronology that quote this document, and highlights.
The button at the top right hides the panel to give the page the full width, and shows it again.

### File details

Press **Edit** to give the file a title, a category, tags and the date it was written, with where that date comes
from. These are the same labels the Files tab shows and the assistant sets. A frozen copy shares the labels of the
document it was made from. Nothing is written to the file.

**Transcribe…**, beside **Edit** on a scan, PDF or picture, has an AI model write the document out in the layout of
the original, as a PDF saved beside it (see [Formatted transcripts](14-file-types.md#formatted-transcripts) in chapter 14).

### Moving between pages

A PDF with more than one page has a page navigator at the top of the screen, beside the zoom buttons. It shows the
page in view and the total, for example **12 of 231**. Use **‹** and **›** to go back or forward a page, or click
the number, type a page, and press Enter to jump straight to it.

### Text and Word documents

A text document (plain text, Word, source code, a transcript) is shown as its text, split into numbered sections of
about 3,000 characters, the same sections the app stores and checks quotes against. Select words to highlight them
or to write a finding that quotes them, as on a PDF page; the panel lists each one by its section ("section 3").
Word formatting (fonts, tables, pictures) is not shown, only the words. There is no area highlight on a text
document, since it has no fixed page to draw a box on.

### Frozen copies of text documents

Copies frozen before text documents could be highlighted directly are still listed and open as before
(**Open the frozen copy** at the top of the original). The assistant can still freeze a document into a PDF of its
text that never changes, when a fixed page is wanted.

- The frozen copy is evidence in its own right, with its own fingerprint, listed under the original with a "↳".
- Its first page says which file it was made from, with that file's fingerprint, and that it shows the text only.
  **The original remains the evidence**; the frozen copy is a working surface.
- **A Markdown file (`.md`)**, such as a document the assistant saved, is frozen rendered for reading: headings,
  lists, tables and emphasis are laid out, without the `#` and `|` marks, and pictures are shown by their
  description only. The first page says so. Highlight the words as they read on the copy; a quote that includes
  Markdown marks will not be found on it.
- **Comments made on the frozen copy belong to the original too.** Open the original and they are listed there,
  with where the same words are in it ("section 3 here · page 2 of the copy"). The Files tab counts them on
  both, and opening or marking the copy is logged as an access to the original.
- A frozen copy is always kept on the computer that made it, whatever the **Keep a sealed copy** setting (Settings › Cloud storage) says,
  because it cannot be made again exactly. Teammates see its record and its comments, and can freeze their
  own copy to view the pages.

### Linked files

Press **Link** to record how this file relates to another file in the project. The link reads as a sentence, "this
file *relation* the other file":

1. Under **This file…**, say how it relates in a few words: "replies to", "is attached to", "is a later version
   of". Common wordings are suggested as you type; any other wording is accepted. It needs at least 3 characters.
2. Under **The other file**, type part of the other file's name, title or folder and choose it from the list. Any
   file in the project's folders can be chosen, including one nobody has opened or labeled yet.
3. Under **Grounds (optional)**, say why, if you wish. The grounds are shown with the link.

The link is then listed here on both files, each naming the other and marked with two joined rings, with who made
it and when; the assistant's links are listed the same way. Click the other file's name to open it: the link you
came by is marked for a moment on the file it leads to. It is
also drawn on the **Graph** view of the Files tab, alongside the links the assistant records (see
[chapter 3](#organizing-files-labels-links-and-a-timeline)). **Remove link** takes it
away. Making and removing a link are both written to the audit log with your name. A frozen copy shares the links
of the document it was made from. Nothing is written to either file.

![The review screen's panel: under Linked files, a brief that refers to a trial transcript, with the grounds for the link](../screens/linked-files.png)

### Findings from a document

- **About selected words:** select words on the page and press **Add a finding**. The finding quotes those words,
  and the app checks them against the stored page when you save, as it does for any quote. A quote needs at least
  8 characters.
- **About the whole document:** press **Add** beside Findings. It quotes nothing, so it is saved as a note, tied to
  the document and listed here and on the Findings tab as "About" that file.

Both carry your name and start as confirmed, like any finding you write yourself.

### The chronology beside a document

Under **Chronology** in the panel are the facts that quote this document, each with its date, status and the words it
quotes; click one to go to its page. To add one, select the words that show the event and press **Add to
chronology** (see [The chronology](06-chronology.md)).

### Reviewing a video

A video opens in a player on the review screen. The AI assistant does not need to have looked at it; this is for
your own review.

1. Play or scrub to the moment that matters and pause.
2. Press **Capture this frame**. The picture is kept with its time in the video, and listed under **Captured
   frames** in the panel with its own SHA-256.
3. Press **Comment** under the frame in the panel to write its **comment**. Type **@** to mention a person or a document.
   Colleagues reply under it, and the thread is resolved, as for a highlight (see
   [Highlighting and commenting](04-highlights.md#highlighting-and-commenting)).
4. To point at something in the picture, open the frame (click its small picture) and click the spot. A numbered
   note appears there; write what it marks in the panel. Click a note's number on the picture to go to what is
   written about it; the note you are reading or writing is marked on the picture. To tell points apart, click a
   note's number in the panel and pick one of the seven colors; a new point is yellow. The frame's small picture
   in the panel shows where its points are. **Back to the video** returns
   to where you paused.

![A frame captured from a video, with two numbered notes on the picture and a comment in the panel](../screens/video-frames.png)

Click a frame's time to jump the video to that moment.

If the video has a speech transcript, it is shown under the player with subtitles over the picture; see
[A recording with its transcript](#a-recording-with-its-transcript).

A captured frame is a document of its own: it appears on the Files tab under the video it came from, with its
own SHA-256 and the moment it was taken, and it is always kept on this computer. Capturing, commenting and removing
are written to the audit log. Removing a frame takes it off the list; the log still says it was captured and what
was written, and the picture stays on record. In a shared project teammates see your frames, comments and notes.

The player is built into the app, so it plays MP4, MOV and WebM files in the common encodings.
A video it cannot play is still fingerprinted and recorded. You can add a finding about the video as a whole; a
frame cannot be quoted in a finding, because there are no words to check.

### Exporting a document's comments

Press **Export** at the top of the review screen to save a PDF of the document with its comments:

- **For a PDF,** the original's pages come first, with each highlight drawn where it is and numbered. Nothing else
  on the pages is changed. If the original cannot be edited (it is damaged, or locked against changes), it is left
  out and the export says so.
- **Then the comments and findings:** the document's details and fingerprint, each highlight in page order with its
  number, color, the quoted words (or a picture of a highlighted area), the comment, who made it and when, the
  replies under it and whether it was resolved, and the findings that quote the document.

Other documents export the comments and findings alone. Each export is recorded in the audit log, with whether the
original was included.

To export one session with the assistant on its own, see
[chapter 2](02-projects-and-sessions.md#exporting-a-session).

### Opening a document in its own window

Click the **open in a new window** icon (a square with an arrow) next to the file name, either at the top of the
review screen or beside each name in the **Files** list. The document opens in a separate window, at the page you were on (from the review screen), so you can keep it beside the project or move it
to another screen. Everything works as it does in the main window: highlights, comments and findings you make there
appear in the project straight away. Close it with the window's own close button, or press Esc.

## Copies the app makes

### Text versions of documents read by OCR

When a document is read by OCR, the app also saves the result as a plain-text file. That file is evidence in its
own right: it has its own fingerprint, is listed under the original with a "↳", and records which document and
which recognizer it was made from. It can be opened, searched and quoted like any other document, and quotes from
it keep the **read by OCR** label.

Opening a text version is always recorded against the original as well, so the original's audit trail includes
every use of its text version.

### Formatted transcripts written by a model

A transcript the assistant makes of a scan or photograph (see
[chapter 14](14-file-types.md#formatted-transcripts)) is saved as a PDF named after the original, ending
`.transcribed.pdf`, with the model's headings, lists and tables. Like a text version it is evidence in its own right,
listed under the original with a "↳" and described as **Formatted transcript written by** the model
that wrote it. Its first lines record the original's SHA-256, the model and when it was made. Each page of the
original starts a new page, headed "page N of the original", with a note when that page was not transcribed.
Transcripts made before this was added are Markdown files (plain text with simple layout marks) ending
`.transcript.md`.

It can be searched, quoted, highlighted and cited like any PDF. Its page numbers are its own: a long page of the
original can run onto a second page of the transcript. It is a model's reading of the pages, not the document:
the assistant is told to say when it quotes from a transcript, and you should check names, dates and amounts
against the original before confirming a finding.

Unlike an OCR text version, a transcript cannot be made again word for word, so it is always kept on the computer
that made it, whatever the **Keep a sealed copy** setting (Settings › Cloud storage) says. A teammate who needs one makes their own.

### Speech transcripts

What the app wrote out from a sound recording or a video's soundtrack (see
[chapter 14](14-file-types.md#speech-in-recordings-and-video)) is saved as a text file named after the original,
ending `.speech.txt`. It is evidence in its own right, listed under the original with a "↳" and described as
**Speech written out by** the recognizer and where it ran: this computer, or the model server you chose. Its first lines record the original's SHA-256, the
recognizer, when it was made, the language it was set to, how long the recording runs and how much of it was too
quiet to hold speech. Then comes one line for each stretch of speech, starting with its times.

It can be searched, quoted, highlighted and cited like any text document. A quote that includes the times at the
start of a line shows a reader where to listen. It is a recognizer's hearing of the recording, not the recording:
the assistant is told to say when it quotes from a speech transcript and to give the time, and you should listen to
that moment before confirming a finding. Making one on this computer sends
nothing anywhere; making one on a model server sends the pieces of the recording that hold sound to that server.
Reading it in a session sends it to the session's model like any other document.

A speech transcript may not come out the same on another computer, so it is always kept on the computer that made
it, whatever the **Keep a sealed copy** setting (Settings › Cloud storage) says. When the recording is in Dropbox or OneDrive, the transcript is
also saved in the app's `_CiteSeal` folder beside it, like the app's other copies, so teammates open the same
transcript. For a recording in a folder on one computer, a teammate who needs a transcript makes their own.

#### A recording with its transcript

Open a video or sound recording that has a speech transcript and the transcript is shown under the player, on the
same screen. From the transcript's own page, **Open the recording** takes you there.

A sound recording's screen is laid out like a video's, without the picture: the player, **Transcribe speech…**
under it, then the transcript. Until a transcript has been made, its place under the player says so.

- **Following along.** The line being said is marked and kept in view as the recording plays. Click a line to play
  from it. With the keyboard, Tab to the transcript, move between lines with the up and down arrows, and press Enter.
- **With a captured frame.** While a captured frame is open over the player, the transcript marks and scrolls to
  the line being said at the frame's moment. **Back to the video** returns it to where the player is.
- **Subtitles.** A video shows each line over the picture as it is said. **Hide subtitles** under the player turns
  them off, and the choice is remembered on this computer. Subtitles are the recognizer's hearing, shown at the
  transcript's times; they are not part of the video and are not in a captured frame.
- **Highlighting and quoting.** Select words in the transcript and pick a color, **Add a finding** or **Add to
  chronology**, as on any text document. The highlight, finding or fact is recorded against the transcript and
  checked against its words. In the panel it is listed with the time the words were said, for example "0:42 in the
  transcript"; click it to take the recording to that moment and listen.
- **How exact the time is.** The time is that of the transcript line the quote starts on, to the second. A quote in
  the middle of a long line goes to the start of that line. A selection can run over several lines, and then
  includes the times at the start of the later ones.

- **Coming back to it.** Elsewhere in the project, a finding, a fact or a highlight that quotes a speech transcript
  opens the recording at the moment the words were said, with the transcript beside it, when you click its
  document name. **Open the transcript** above the transcript shows it as a document of its own.

When a recording has more than one speech transcript, the newest is shown; the others open from the Files tab. A
transcript that is not on this computer is not shown beside the recording. Opening a recording this way is logged
as opening both the recording and its transcript.
