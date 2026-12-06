# 4. Highlights

A highlight marks a passage in a document, with an optional comment and replies under it. You and the assistant make
highlights on the document screen; the **Highlights** tab lists every one in the project.

Beyond marking and commenting, you can:

- give a highlight [tags](#tags) to sort it by;
- [link two passages](#linked-passages) that belong together, in the same document or in two;
- [filter the project's highlights](#every-highlight-in-the-project) by words, file, who marked them, color or tag;
- lay highlights out on [the board](#the-board), with notes and groups.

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
  the pencil and bin that appear beside their name when you point at it. A deleted reply leaves "A reply by … was
  deleted" in its place, and the audit log keeps what it said.
- **Resolve:** press **Resolve** once a thread's question is settled. The thread folds into one line, marked with a
  seal, saying who resolved it and when; **Show** opens it and **Reopen** starts it again. Changing a highlight's color
  or comment does not reopen its thread. [Owners and reviewers](10-teams.md#roles) can reply and resolve; viewers can
  read the threads.
- **Quoted in findings:** passages that findings quote are underlined on the page and listed under Findings in the
  panel, with a seal on those a person has confirmed.
- **Highlight an area:** press the area button at the top of the document screen (a square inside corners), drag a
  box on the page, and pick a color. Use it for a signature, a stamp, a face in a photograph or part of a
  screenshot. An area needs no words, so you can draw one on any PDF page, scanned or not, before the scan has been
  read, and on a picture file (JPEG, PNG and the like). A document beside its transcription has no such button in the
  bar: choose **Highlight an area** in the pane's **⋯** menu (see
  [chapter 3](03-files.md#a-document-beside-its-transcription)),
  and a button for it shows beside **⋯** until you stop. An area is listed as "An area of the page" ("An area of the
  picture" on a picture file) and takes a comment like any highlight. Press the button again, or Esc, to go back to
  selecting words. An area cannot be quoted in a finding, because there are no words to check. A frame captured from
  a video takes numbered notes instead (see [Reviewing a video](03-files.md#reviewing-a-video)).

  ![An area highlight drawn around a trial exhibit sticker, listed in the panel as "An area of the page" with its comment](../screens/area-highlight.png)

- **Place a numbered point:** press the pin button beside the area button (beside a transcription, choose **Place a
  numbered point** in the pane's **⋯** menu), click the spot on the page or picture,
  and pick a color. A numbered pin marks the spot, listed as "Point 3 on the page". Numbers count up on each document
  and are never reused, so "point 3" keeps meaning the same spot after another point is removed. Like an area, a
  point takes a comment and cannot be quoted in a finding. When you export a document's comments, each point is drawn
  on the original as a numbered pin, with its comment as a note a PDF reader can open, and the list shows the page
  around it.

**Scanned PDFs** can be highlighted by their words too. The app lays the words OCR read on each page invisibly over
the picture, so you select them like any other text. Each page is read when you reach it, about a second after it
appears. What you select is the OCR's reading, which can be wrong, so check it against the picture.

Some scanned files have text of their own under the picture, such as an earlier program's hidden layer. On a page
read by OCR the app does not lay that text over the picture: you select OCR's words, which are the words the app
searches and quotes (see [chapter 14](14-file-types.md#which-pages-of-a-pdf-are-read-by-ocr)). A scanned page that
carries a short digital stamp (an exhibit number, a case number) is read by OCR like any other scanned page, and
keeps the stamp's text.

On a scanned page the words are selected in the order you read the page: down the page, and along each row from left to
right, whatever order OCR found them in. A drag that ends in the empty space past the end of a line selects to the end of
that line. Where a page sets running text in two columns, the words are laid down the left column and then the right
one, so a drag down a column takes that column only. Where a page sets lines across from each other, such as the caption
of a court filing, rows run across the page, so a selection down one side also takes in the other side's words on the
rows between. To take one side alone, select a line or two at a time, or draw an area. A selection can begin in a
header and run on into the page, or run on into a footer or a stamp (see
[chapter 14](14-file-types.md#what-ocr-reads-and-how-it-is-written)).

A highlight made on a document that was split from a larger file (see
[Files that hold several documents](03-files.md#files-that-hold-several-documents)) is also a highlight on that file. It is
drawn on the file's own page (page 1 of a part that starts on page 3 is page 3 of the file) and listed in the file's
panel under **Highlights and comments**, marked "Marked on State's Exhibit 302, page 1", where the part's name opens
the part. You can comment on it, change its color or remove it from either screen. A highlight made on the file's
page over a part is not copied to the part.

A highlight is tied to the page and the exact words, and the app refuses one whose words are not on that page. The
same rule holds for the assistant's highlights and for the quotes in findings.

## Tags

A tag is a word to sort highlights by, such as "alibi" or "payments". You give a highlight tags on its card in the
panel and then find every highlight with a tag on the **Highlights** tab.

- To add a tag, type it in the **+ tag** box on the highlight's card and press Enter, or separate several with
  commas. Tags already given to the project's highlights are offered as you type. Tags are kept in lower case, each
  once, up to 20 on a highlight.
- To take a tag off, press the **×** on the tag. Changing a highlight's color or comment keeps its tags.
- To find highlights by tag, choose a tag in the **Tag** menu on the **Highlights** tab: it shows only the highlights
  that have the tag you chose, whatever other tags they have. The menu takes one tag at a time. The word filter finds
  tags as well as quotes and comments.

Tags are shared with the project's members and written to the audit log with the highlight. A file's own tags (on the
Files tab) are separate.

## Linked passages

You can link two passages that belong together, such as a statement and the record that contradicts it, and say why.
Highlight both first: a link joins two highlights, so each end is a passage already checked against its page.

1. On a highlight's card in the panel, press **Link to another passage**.
2. Under **Link to**, type some of its words, its document's name, its comment or a tag, and choose it from the list.
   Any highlight in the project can be chosen, in any document.
3. Under **Why**, if you like, say how they relate, or press one of the common reasons under the box
   (**contradicts**, **confirms**, **replies to**, **same event**). Press **Link**. Esc closes the list under the
   box, and again the form.

The link is listed under both highlights, each naming the other passage, where it is ("phone.xlsx, page 1") and why.
The new one is lit for a moment as it appears. Press the passage to open it at its page. The columns button beside it
shows the two passages [side by side](03-files.md#any-two-documents-side-by-side), each at its page. The **×** takes
the link away, with **Undo** on the notice for a few seconds.

Two passages can be linked once. Removing a highlight removes its links too. On the **Highlights** tab a highlight
says how many passages it is linked to. You can also make links on [the board](#the-board), where a line joins two
linked passages; pressing the line is where you say or change why two passages are linked.

Owners and reviewers make and remove links, and change why; viewers see them. Links are shared with the project's
members, and making or removing one, or changing why, is written to the audit log with the words at both ends.

## Every highlight in the project

![The Highlights tab: the word filter, the file picker and the colors with their counts, the count of highlights with the order under them, and one document with a highlighted area of a page](../screens/highlights.png)

The project's **Highlights** tab lists every highlight, grouped by document. You can filter the list by words, file,
who marked a highlight, color and tag, put the documents in the order you want, and copy a passage with its citation.

Each highlight shows the quoted words (or "An area of the page", or "Point 3 on the page"), the comment, the page, who
made it and when, how many replies it has and whether its thread is resolved. A highlight the assistant made starts with
**AI assistant** and says whom it was working for. Click one to open its document at that page; click a document's name
to open it at the start. A passage longer than five lines is cut short here with an ellipsis, and shown whole while you
filter by words; its document always shows it whole.

Above the list are the filters:

- By words: type in **Filter by words in a quote, comment or tag** to show only the highlights with those words. Each
  word typed must be in the quote, the comment or a tag, and is underlined where it occurs.
- By file: the file picker is the same as the audit log's. Type part of a file's name and choose it from the list
  (each file shows how many highlights it has) to show only that file. Escape closes the list, and again clears the
  choice.
- By who marked it: **Marked by** shows only what people marked, only what the assistant marked, or one member's own
  highlights. It appears when the assistant or more than one member has made highlights.
- By color: the colored dots, with **All**, show only one color's highlights. The number beside each is how many the
  other filters leave in that color, and a color with none cannot be chosen (point at a dot for the color's name).
- By tag: the **Tag** menu shows only the highlights that have the tag you choose, whatever other tags they have. It
  takes one tag at a time (see [Tags](#tags)).

Under the filters, at the left, is how much is shown ("7 of 18 highlights in 5 files"), with **Clear filters** when a
filter is narrowing the list. At the right, **Order** puts the documents with the newest highlight first, by file name
or by how many highlights each has, and **Collapse all** folds every document shown (**Expand all** opens them). Each
document's arrow at the left folds or opens its highlights. Point at a document, or move to it with the keyboard, for
its up and down arrows, which move it one place among the documents shown; documents a filter is hiding stay where
they were. Moving a document sets **Order** to **My order**, which stays on the menu when you choose another order.
The order is kept for each project on this computer. The filters and what is folded are not kept when you leave the
tab. The filters and the line under them stay at the top while the list scrolls, and each document's name stays at the
top of its highlights while you scroll through them. When nothing matches, **Show instead** offers each filter that,
let go, would show something ("220 with any words"). A project with a great many highlights draws them as you scroll.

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

## The board

The **Board** tab lays out highlights from any of the project's documents beside one another, with notes of your own
and boxes to group them, the way you would on a table. On it you can move and size the cards, zoom in and out, and
link two passages by pressing one card and then the other. A project can have several boards; each has a name.

![The board: a statement's highlight in a group headed "Where he says he was", two highlights from phone records beside it, one joined to it by a dashed line labeled "contradicts", and a note under them](../screens/board.png)

- **Making a board.** Press **Make a board** the first time. After that, the **⋯** menu beside the board's name
  (**More for this board**) has **Rename**, **New board** and **Delete this board…**, which asks first: the highlights on
  the board stay in their documents. With more than one board, the name is a menu that chooses which is shown. The
  board you were on is shown again when you come back to the tab, on this computer.
- **Putting highlights on it.** The list at the left is every highlight in the project, each in its own color; type in
  **Words, document or tag** to narrow it. Drag a highlight onto the board (the board lights up to say it will take it),
  or press **+** beside it to put it near the top left of what is in view. Its words are inked again as it lands. A
  highlight already on the board has a dashed edge in the list; its eye button moves the board to bring the card into the
  middle of the window. A highlight is on a board once. A project with more than 300 highlights lists the first 300
  and asks for words to narrow the list.
- **Each card** shows the quoted words in the highlight's color, its comment and tags, and where it is ("statement.pdf,
  page 2"): press that to open the document at the passage. Point at a card, or tab into it, for its buttons: the link
  button, and the **×** that takes the card off the board (the highlight stays). A card whose highlight was removed
  says so and can be taken off.
- **Notes.** **Note** in the bar adds a card to write on. What you write is kept when you leave the box. Point at a note
  for its colors; press a color again for none.
- **Groups.** **Group** adds a box with a heading. Drag its heading to move it and every card whose top left corner is
  inside it; drag its bottom right corner to size it. The **×** on a group, shown when you point at it, removes the box
  and leaves its cards.
- **Moving cards.** Drag a card by the dotted strip along its top: it lifts while you carry it and settles where you
  let go. With the keyboard, tab to that strip (or a group's heading) and press the arrow keys; hold Shift for larger
  steps. The new place is kept a moment after you stop, or when you leave the tab.
- **Making a card wider or narrower.** Point at a card and drag the handle on its right edge; a card is between 140 and
  1,200 points wide, and as tall as what it holds. A note grows as you write. With the keyboard, tab to the card's
  strip and hold Alt (Option on a Mac) with the left and right arrows. A group is sized by its bottom right corner, or
  with Alt and the arrows on its heading.
- **Moving around the board.** Scroll, or drag the board's background (or the inside of a group), to move around it.
  Pinch on a trackpad, or hold Cmd (Ctrl on Windows and Linux) and scroll, to zoom about the pointer, from 10% to 250%.
  The corner of the board has **−**, the zoom (press it for actual size), **+** and **Fit**, which shows every card.
  When cards are out of the window, a button there says how many ("3 cards out of view") and brings them all in. With
  the board itself chosen from the keyboard, plus and minus zoom, zero shows every card, one goes back to actual size,
  and the arrow keys move around. The zoom and the place are kept for each board on this computer.
- **Linking on the board.** Press the link button on a card, then the card of the other passage, or its link button
  (**Link to this passage**) from the keyboard. While you choose, a thread runs from the first passage to the pointer,
  and to the middle of the card you point at. The two are [linked](#linked-passages) as from the document screen, and
  the new line draws itself between them. Esc or **Cancel** stops. A line is drawn between any two linked passages that
  are both on the board.
- **Changing a link.** The middle of each line carries why the two are linked, or a small circle where nobody has
  said. Press it, or anywhere along the line (once or twice), for the link's box: the two passages, **Why** with the
  common reasons (**contradicts**, **confirms**, **replies to**, **same event**) and **Save**, **Show side by side**,
  which opens the two documents beside each other at their pages, and **Remove link**, with **Undo** on the notice for
  a few seconds. Emptying **Why** and saving takes the reason away. With the keyboard, tab to the middle of the line
  and press Enter. Esc, or a press anywhere else, closes the box. Viewers see the passages and why, and can show them
  side by side.
- **Following a link.** Point at a card, or tab into it, and its links come forward, solid, with the cards at their
  other ends outlined.
- **If a change cannot be saved** (a teammate deleted the board meanwhile, say), a notice says so and the board goes
  back to how it was last saved, so what you see is what is kept.

Owners and reviewers change boards; viewers see them without the controls. Boards are shared with the project's
members. When two people move cards on the same board at once, the board as last saved is the one kept. Every change is
written to the audit log: what was brought on or taken off, notes written, changed or removed (with their words),
groups made or removed, and how many cards were moved. A card shows its highlight and holds no words of its own, so
what it quotes is what the highlight quotes.
