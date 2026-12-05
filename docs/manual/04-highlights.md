# 4. Highlights

A highlight marks a passage in a document, with an optional comment and replies under it. You and the assistant make highlights on the document screen; the **Highlights** tab lists every one in the project.

## Highlighting and commenting

![The document screen: a trial exhibit with a highlighted line, and the panel with the findings that quote it and the comment](../screens/viewer-highlight.png)

- **Highlight:** select words on the page and pick one of seven colors: yellow, green, blue, pink, orange, purple
  or teal.
- **Comment:** press **Comment** under the highlight to open the box. Making a highlight does not open it, so you can
  mark several passages first. Press Enter, or the return-key button in the box, to save; Shift+Enter starts a new
  line; Esc or **Cancel** closes the box without saving. To change a comment, point at it and press the pencil. Type
  **@** to mention a person on the project or another document: a person's name shows in bold, and a document's name
  is a link that opens it. A mention of a document also links this document's file to that one (see
  [Linked files](03-files.md#linked-files)).
- **Find its comment:** click a highlight on the page and the side panel scrolls to its comment and marks it,
  reopening the panel if you had put it away.
- **Find it on the page:** click a highlight in the panel and the document moves to its page. In a spreadsheet it
  moves to the words themselves, and for a passage a finding quotes, to the cells the citation names, outlined (see
  [Spreadsheets](03-files.md#spreadsheets)).
- **Change or remove:** each highlight has color dots and a **Remove highlight** button. Removing a highlight also
  removes its replies, and the audit log keeps a record of what it said. A notice at the top right says
  "Highlight removed." with **Undo** for a few seconds: press it and the highlight is back as it was, with nothing
  recorded. The removal happens, and is logged, when the notice goes. Deleting a reply, removing a captured frame and
  removing a link between files work the same way.
- **Reply:** once a highlight has a comment, the button reads **Reply**. Write and save a reply as you would a
  comment. Each reply shows who wrote it and when. Only its writer can change or delete it, with
  the pencil and bin that appear beside their name when you point at it. A deleted reply leaves "A reply by … was deleted" in
  its place, and the audit log keeps what it said.
- **Resolve:** press **Resolve** once a thread's question is settled. The thread folds into one line, marked with a
  seal, saying who resolved it and when; **Show** opens it and **Reopen** starts it again. Changing a highlight's color
  or comment does not reopen its thread. [Owners and reviewers](10-teams.md#roles) can reply and resolve; viewers can read the threads.
- **Quoted in findings:** passages that findings quote are underlined on the page and listed under Findings in the panel, with a seal on those a person has confirmed.
- **Highlight an area:** press the area button at the top of the document screen (a square inside corners), drag a
  box on the page, and pick a color. Use it for a signature, a stamp, a face in a photograph or part of a
  screenshot. It needs no words, so it works at once on any PDF page, scanned or not, without waiting for the scan to
  be read, and on a picture file (JPEG, PNG and the like). A document beside its transcription has no such button in the bar: choose
  **Highlight an area** in the pane's **⋯** menu (see [chapter 3](03-files.md#a-document-beside-its-transcription)),
  and a button for it shows beside **⋯** until you stop. It is listed as "An area of the page" ("An area of the
  picture" on a picture file) and takes a comment like any highlight. Press the button again, or Esc, to go back to
  selecting words. An area cannot be quoted in a finding, because there are no words to check. A frame captured from
  a video takes numbered notes instead (see [Reviewing a video](03-files.md#reviewing-a-video)).
- **Place a numbered point:** press the pin button beside the area button (beside a transcription, choose **Place a
  numbered point** in the pane's **⋯** menu), click the spot on the page or picture,
  and pick a color. A numbered pin marks the spot, listed as "Point 3 on the page". Numbers count up on each document
  and are never reused, so "point 3" keeps meaning the same spot after another point is removed. Like an area, a
  point takes a comment and cannot be quoted in a finding. When you export a document's comments, each point is drawn
  on the original as a numbered pin, with its comment as a note a PDF reader can open, and the list shows the page
  around it.

**Scanned PDFs** can be highlighted by their words too. The words OCR read on each page are laid invisibly over the
picture, so you select them like any other text. Each page is read when you reach it, about a second after it
appears. What you select is the OCR's reading, which can be wrong, so check it against the picture. A page read by
OCR is selected by OCR's words even when the file has text of its own under the picture, such as an earlier program's
hidden layer; that text is not laid over it, so the words you select are the words the app searches and quotes (see
[chapter 14](14-file-types.md#which-pages-of-a-pdf-are-read-by-ocr)). A scanned page that carries a short digital stamp
(an exhibit number, a case number) is still read by OCR, not mistaken for a page that already has text, and keeps the
stamp's text.

On a scanned page the words are selected in the order you read the page: down the page, and along each row from left to
right, whatever order OCR found them in. A drag that ends in the empty space past the end of a line selects to the end of
that line. Where a page sets running text in two columns, the words are laid down the left column and then the right
one, so a drag down a column takes that column only. Where a page sets lines across from each other, such as the caption
of a court filing, rows run across the page, so a selection down one side also takes in the other side's words on the
rows between; select a line or two at a time, or draw an area, to take one side alone. A selection can begin in a
header and run on into the page, or run on into a footer or a stamp (see
[chapter 14](14-file-types.md#what-ocr-reads-and-how-it-is-written)).

A highlight made on a document that was split from a larger file (see
[Files that hold several documents](03-files.md#files-that-hold-several-documents)) is also a highlight on that file. It is
drawn on the file's own page (page 1 of a part that starts on page 3 is page 3 of the file) and listed in the file's
panel under **Highlights and comments**, marked "Marked on State's Exhibit 302, page 1", where the part's name opens
the part. You can comment on it, change its color or remove it from either screen. A highlight made on the file's
page over a part is not copied to the part.

A highlight is tied to the page and the exact words, and is refused if those words are not on that page. Finding
quotes are held to the same rule, and it applies to the assistant's highlights too.

## Every highlight in the project

![The Highlights tab: the word filter, the file picker and the colors with their counts, the count of highlights with the order under them, and one document with a highlighted area of a page](../screens/highlights.png)

The project's **Highlights** tab lists every highlight, grouped by document: the quoted words (or "An area of the
page", or "Point 3 on the page"), the comment, the page, who made it and when, how many replies it has and whether its
thread is resolved. A highlight the assistant made starts with **AI assistant** and says whom it was working for.
Click one to open its document at that page; click a document's name to open it at the start. A passage longer than
five lines is cut short here with an ellipsis, and shown whole while you filter by words; its document always shows it
whole.

Above the list are the filters. Type in **Filter by words in a quote or comment** to show only the highlights with
those words; each word typed must be in the quote or the comment, and is underlined where it occurs. The file picker
is the same as the audit log's: type part of a file's name and choose it from the list (each file shows how many
highlights it has) to show only that file; Escape closes the list, and again clears the choice. **Marked by** shows
only what people marked, only what the assistant marked, or one member's own highlights; it appears when the
assistant or more than one member has made highlights. The colored dots, with **All**, show only one color's
highlights. The number beside each is how many the other filters leave in that color, and a color with none cannot be
chosen (point at a dot for the color's name).

Under the filters, at the left, is how much is shown ("7 of 18 highlights in 5 files"), with **Clear filters** when a
filter is narrowing the list. At the right, **Order** puts the documents with the newest highlight first, by file name
or by how many highlights each has, and **Collapse all** folds every document shown (**Expand all** opens them). Each
document's arrow at the left folds or opens its highlights. Point at a document, or move to it with the keyboard, for
its up and down arrows, which move it one place among the documents shown; documents a filter is hiding stay where
they were. Moving a document sets **Order** to **My order**, which stays on the menu when you choose another order.
The order is kept for each project on this computer. The filters and what is folded are not kept when you leave the
tab. A project with a great many highlights draws them as you scroll.

Point at a quoted highlight, or move to it with the keyboard, for the copy button at the end of its first line: it
copies the passage with where it is from, as "“the words” (File.pdf, page 4)", and says **Copied with its citation**.
With the keyboard on a highlight, the up and down arrow keys go to the one before and the one after, across
documents. A folded document shows a dot for each color in it after its count. When you come back from a document
where you made a highlight, the new one is drawn in its ink and brought into view, and its document is opened if it
was folded.

Before anything is marked, the tab shows a line of print with a passage highlighted in it and the seven colors under
it; press a color to see the passage in it. **Browse the files** goes to the Files tab. When the filters leave nothing,
the tab says what was asked for ("No pink highlights by the AI assistant with “DNA”.") and, under it, what letting go
of one filter would show, such as **1 in any color** or **3 marked by anyone**; press one to let that filter go.

![An area highlight drawn around a trial exhibit sticker, listed in the panel as "An area of the page" with its comment](../screens/area-highlight.png)
