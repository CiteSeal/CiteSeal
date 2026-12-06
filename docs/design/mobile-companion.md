# CiteSeal for phone and tablet

Status: plan, December 6, 2026. Nothing here is built. The website must not mention a mobile app until one ships and
is in the manual (see `PRODUCT.md`).

## Decisions this plan starts from

- **A companion, not a replacement.** The phone and tablet apps work on projects a desktop set up. Creating a
  workspace, adding people and roles, adding folders, connecting models, running the automated checks, splitting
  files, transcription and exports all stay on the desktop.
- **Native interactions first.** The apps are built around touch, the Pencil, the keyboard on an iPad, the system
  share sheet, notifications, haptics and the platforms' own text selection and navigation. They are not the desktop
  screens made smaller.
- **The same evidence rules.** Every document shown is checked against its fingerprint first, every opening is in the
  audit log under the person and the device, and nothing quotes words that are not on the page. A highlight made on a
  tablet is held to exactly the rule a highlight made on a desktop is.
- **Phones and tablets do different jobs.** A phone is for deciding, answering and reading on the move. A tablet is for
  reading closely, marking and laying out: LiquidText's ground, and where the roadmap's top open item (the board beside
  the document) is built first.
- **iPhone and iPad first, Android phones and tablets next, from the same code.** Lawyers and investigators buy
  iPads for reading; Android follows once the iOS apps hold up.

## What each device is for

| | Phone | Tablet |
|---|---|---|
| The moment | Between meetings, in court, on a train; a minute at a time | At a desk or on a sofa with a case file; an hour at a time |
| The jobs | Decide what the assistant proposed; answer a teammate; check a passage; ask a question | Read a document closely; highlight, tag and link; lay passages out on a board; compare two documents |
| Input | One thumb; voice for longer replies | Finger, Pencil, keyboard and trackpad |
| What it never does | Edit a board, compare long documents | Anything the desktop keeps (below) |

## What stays on the desktop

- Setting up: the workspace, the server, people, roles, verifying other people's computers.
- Projects: creating, renaming, deleting, adding or removing folders, cloud connections for the team.
- AI models: profiles, keys, endpoints. The phone never holds a model key and never runs a model.
- Reading at scale: the automated checks, the search index of every document, OCR, speech transcripts, formatted
  transcripts, splitting a file into documents.
- Exports and the full audit log with chain verification. (A device shows the log of what it did, read-only.)
- Documents in folders on a computer. A phone cannot reach them; it says which computer holds them.

## How it works

### The phone is another of the person's computers

The workspace server already treats each computer as a device with its own keys, verified by a 12-digit code before
a project's key is wrapped for it (`src/main/e2e.ts`, `server/src/routes/members.ts`). A phone or tablet is one more
device of the same member.

**Pairing, from the desktop.** Settings › Workspace server › **Add a phone or tablet** shows a QR code holding the
server's address, a one-time token that lets a device join as this member, and the desktop's public keys.

1. The person opens the app on the phone and scans it with the system camera or the app's own scanner.
2. The phone makes its keys in the Secure Enclave (iOS) or StrongBox / Keystore (Android), joins, and shows its
   verification code. The desktop shows the code it received and asks **Is this the code on your phone?**
3. One tap on the desktop verifies the phone, and the phone verified the desktop from the QR code: both directions at
   once, with both screens in front of the same person.
4. The desktop wraps the keys of the member's projects for the phone. A teammate's desktop does the same the next time
   it runs, as it does for any new computer.

The phone appears under Settings › Team with the member's computers, marked as a phone or tablet. Removing it, or
removing the member, revokes its keys; the app deletes everything it holds the next time it reaches the server, and
at once if the person signs out on it.

**Without a server.** The companion needs a team workspace: a self-hosted server or CiteSeal Cloud. A person working
alone on one computer can make a workspace of one. Pairing a phone straight to a desktop on the same network, with no
server, is under **To decide**.

### What it keeps on the device

- **The project logs and sessions** of the projects the person chooses to have on the device (all, by default, on a
  tablet; the latest five on a phone). They are fetched, checked (each entry's signature and its place in the hash
  chain, as `src/main/share/replica.ts` does) and decrypted on the device.
- **A store** in SQLite, encrypted with a key held in the Keychain or Keystore, in the platform's strongest data
  protection class (on iOS, readable only while the device is unlocked). Never in iCloud or Google backups.
- **Documents opened recently**, in a cache with a size limit the person sets (1 GB by default on a tablet, 300 MB on a
  phone), read-only, deleted oldest first. A document can be **kept for offline** until it is let go.

### Documents come from cloud storage, with the person's own sign-in

The server never holds documents, and neither will the phone's path to them. The person signs in to Dropbox or OneDrive
on the device, once (OAuth with PKCE and the app's own redirect; the app registrations add a mobile redirect URI). The
app then:

1. finds the file the evidence record names, in the shared folder, as the desktop does for a teammate;
2. downloads it read-only and computes its SHA-256 on the device;
3. shows it only if the fingerprint matches the record, and otherwise says **This file has changed since it was
   recorded** and shows nothing of it;
4. writes an `evidence.access` entry, naming the person, the device and its model, and why it was opened.

A document in a folder on a computer says **On Rey's MacBook Pro. Open it there, or move the project's folder to
cloud storage.** Copies the app made (OCR text versions, formatted transcripts, frozen copies, captured frames) are in
the cloud folder's `_CiteSeal` folder already (`src/main/connectors/derived.ts`), and are fetched and checked the same
way.

### One reading of every document, shared with the desktop

Quotes are checked against the text the app reads from a document. If the tablet read a PDF differently from the
desktop (a ligature, a column order, a hyphen), a highlight made on one could be refused on the other, or drawn in the
wrong place. So:

- **The words come from the same code.** The readers in `src/main/` that do not need Node (the PDF text reader on
  pdf.js, Word, Excel, PowerPoint, email) move into a `core` package, with the quote check (`quoteCheck.ts`,
  `shared/text.ts`), the log replica and the encryption formats. The apps run that package on the device, in the
  JavaScript engine they already have. pdf.js runs in a worker of its own.
- **The pages are drawn natively** (PDFKit on iOS, PdfRenderer or PDFium on Android), for scrolling, zoom and selection
  that feel like the platform. A selection is turned into words by the core's reading of the page, and checked there.
- **Scans use the desktop's reading.** OCR is not run on the phone: Apple's and Google's recognizers read differently
  from the desktop's, and a quote must match the words on record. The desktop already keeps the OCR text version in
  `_CiteSeal`; it also saves the positions of the words it read there (today they are kept only on the computer that
  read them), so the tablet can lay them over the picture and select them. A scan nobody has read on a desktop yet
  can be read and marked by areas and points, not by words.

### The assistant answers on a desktop

The phone asks; a desktop answers. Every message to a session already goes through the server's queue, and once a
message has waited 30 seconds any writer's computer that has the session open may run it
(`server/src/routes/chats.ts`). The phone uses exactly that:

- **Ask** opens a session of the project, or starts one, and sends the message to its queue, marked as sent from a
  device that cannot run it, so a desktop takes it at once instead of after 30 seconds.
- While a desktop answers, the phone shows the steps live (the same live messages the desktop's watch view uses), and
  on iOS a **Live Activity** on the Lock Screen: "Answering on Rey's MacBook Pro · reading 3 documents". Android shows
  an ongoing notification.
- When no computer can answer, the phone says so: **Waiting for a computer with this project to answer. It will run
  when one opens.** The desktop gains a setting, **Answer questions sent from my phone**, that keeps it ready while it
  is on (it already stays in the menu bar when its window is closed).
- The answer arrives as a notification. Findings and facts it proposes land in the Inbox like any other.

Model keys, documents in folders on a computer, and the cost of the model all stay on the desktop.

### Notifications without the server reading anything

The server cannot read project names or content, and should not start to. A push says only "something changed in
project 7f3a…", which the server already knows.

- The app registers its push token with the workspace server. The server sends a content-free wake through a **push
  gateway** run by the publisher (Apple and Google deliver only to the publisher's app key). The gateway sees a
  device token and a time, nothing else, and keeps neither.
- On iOS a Notification Service Extension wakes, fetches the new entries, decrypts them on the device and writes the
  notification itself: "Dana confirmed 3 findings in Doe inquiry". Android does the same from a data message.
- What the desktop notifies about (proposed findings, mentions, replies, being added to a project, a computer to
  verify) is what the phone notifies about, with per-project and quiet-hours settings.
- **Lock Screen privacy:** by default a notification on a locked device says "CiteSeal: 3 new in a project" and names
  nothing. Showing project names and words when locked is a setting, off by default, and a workspace policy can forbid
  it.
- A self-hosted server can be set to send no pushes at all; the app then fetches when it is opened, and when the
  platform lets it run in the background.

### Working without a connection

Confirming, rejecting, replying, highlighting, tagging and linking work offline. Each action is signed when it is
made, kept in an outbox as the desktop keeps one, and sent when the device is back online, in order. The rules for two
people changing the same thing at once are the desktop's (replies both stand, the board saved last wins). The app
shows what is waiting: **3 changes will be sent when you are back online.**

### Building it

**React Native (New Architecture) with native modules where the platform does it best**, for these reasons:

- The evidence core must be the desktop's own TypeScript, not a rewrite, or highlights and quotes drift apart between
  devices. React Native runs it as it is.
- Navigation, lists, gestures and haptics are native (react-native-screens, Gesture Handler, Reanimated), not drawn in
  a web view.
- What only a platform does well is written natively and wrapped: PDFKit and PDFium page views with native selection,
  PencilKit hover and Pencil Pro squeeze, Live Activities, the Notification Service Extension, widgets, Scribble, the
  document scanner (later), Stage Manager multiple windows.

Rejected: fully native Swift and Kotlin apps (the best feel, but the evidence core written three times); wrapping the
desktop's React screens in a web view (not native interactions, which is the point).

The work starts by splitting the engine: the parts that need Node (`fs`, `node:sqlite`, `node:crypto`, the connectors'
HTTP) behind interfaces, the rest a `core` package the desktop, the server's tests and the apps all import. The
encryption formats move from Node's crypto to an implementation both sides share (Ed25519, X25519, AES-256-GCM as
today), with the desktop's tests checking both produce the same bytes.

## The phone

### Navigation

A tab bar with four tabs, and the project chosen at the top of each:

- **Inbox:** everything waiting for this person, newest first: findings, facts, review-table answers and who's-who
  entries proposed for them to decide; mentions; replies to their threads; answers to their questions.
- **Projects:** the project's findings, chronology, highlights, people, boards and documents, as lists.
- **Ask:** the project's sessions; a new question.
- **Search:** the project's findings, facts, highlights, comments and people, searched on the device. Searching the
  words of every document needs the desktop's index; **Search the documents on a computer** sends the search to a
  desktop as a question and lists the hits that come back, each opening its page.

### Deciding: the Inbox

The job a phone does best. Each proposed finding, fact or answer is a card: what it claims, then its quotation in its
highlight ink, the document and page, and a crop of the page around the words (from the native page view, drawn on the
device).

- **Swipe right to confirm**, left to reject, with the seal pressing in and a success haptic on confirm, a lighter one
  on reject. The swipe only commits past a threshold; short of it, the card springs back. **Undo** stays on screen for
  five seconds.
- **Tap** opens the card whole: every quotation, the second check if one was asked for, the thread under it.
- **Open the page** goes to the document at the passage, the words lit.
- A rejection asks for a reason only where the desktop asks for one.
- There is no "confirm all". Confirming is a decision about evidence; it is made one card at a time, as on the
  desktop's review screens.
- Accessibility actions replace the swipe for VoiceOver and Switch Control: **Confirm**, **Reject**, **Open the page**
  in the rotor.

### Reading and marking

- The native page view: scroll, pinch to zoom, double-tap to fit the width, a page scrubber along the edge.
- **Long-press to select** with the system's handles. The edit menu offers **Highlight**, **Comment**, **Tag**,
  **Link to…**, **Add to chronology**, **Copy with citation**. Highlight opens a row of the seven colors.
- **Areas and points:** a button in the bottom bar turns on area marking (drag a box) or points (tap a spot); the
  same as the desktop's two tools.
- The highlight's card slides up as a sheet with its comment, tags, thread and links; a detent shows half the page
  above it.
- **Find in document**, and next and previous hit.
- **Compare two passages:** a linked passage opens in a second sheet; on a large phone held sideways the two sit side
  by side. Two whole documents side by side is for the tablet.

### Answering

Threads, replies and @mentions as on the desktop, with the system keyboard and dictation. A reply typed offline waits in
the outbox. Mentioning a document offers the project's documents by name.

### Reading what the team has built

- **Chronology:** a vertical timeline with each year's heading kept at the top, filter chips for a person or an issue,
  each fact opening its passage.
- **Who's who:** read, with each person's documents and facts.
- **Boards:** read on the phone, with pinch, pan and Fit; a card opens its passage. Laying a board out is for the
  tablet.
- **Highlights:** the Highlights tab's list, filters and tags.

### Phone touches that earn their place

- A **widget** on the Home Screen: "4 to decide in Doe inquiry", counts only unless names are allowed.
- **Siri and Shortcuts / App Actions:** "Ask CiteSeal about Doe inquiry…" opens Ask with the words dictated.
- **Copy with citation** puts "“the words” (File.pdf, page 4)" on the clipboard, as the Highlights tab does.
- **Universal links:** a CiteSeal link to a finding or a passage, sent by a teammate, opens it on the phone if the
  person is on the project.

## The tablet

### Layout

A split view of three columns that collapse with the window: the project's documents and lists on the left, the
document in the middle, and the details panel on the right (as on the desktop: findings, highlights, links, chronology
beside the document). In Slide Over or a narrow Stage Manager window it falls back to the phone's layout.

### The board beside the document

The roadmap's first open item from LiquidText, built here first because a tablet is where it is used.

- The board opens as the right-hand column, beside the document, with the same zoom, pan and Fit as on the desktop,
  by pinching and two-finger panning.
- **Drag words onto the board:** select words, then drag the selection out of the page onto the board. It becomes a
  highlight (checked against the page like any other) and its card, where it is dropped, in one gesture.
- **Drag a card back** onto the document to open its passage; tap a card to go to it without leaving the board.
- Cards are moved by dragging, sized by their edge, grouped by drawing a box around them with two fingers and choosing
  **Group**. Every change is a board change on the desktop too, with the same log entries.

### The Pencil

The Pencil marks what the app can check; it does not draw ink that is stored, as the roadmap decides.

- **Highlight by stroking over words.** The stroke snaps to whole words as it goes, the snapped words lit under the
  tip; lifting the Pencil makes the highlight. With hover (on iPads that have it) the words that would be taken are
  shown before the tip touches.
- **Draw a box** around a signature or a stamp for an area highlight; a tap marks a numbered point.
- **Double-tap** (or squeeze, on the Pencil Pro) opens the seven colors at the tip.
- **Draw a line from one highlight to another**, on the board or across two documents side by side, to link them; a
  sheet asks why, with the common reasons as buttons.
- **Scribble** writes into comments, tags and replies by hand, turned into text by the system.
- Fingers scroll and select; the Pencil marks. A setting lets a finger mark too, for people without a Pencil.

### Two documents, and more

- **Side by side** as on the desktop: two panes, a document twice or two documents, each at its own place, with **Link
  scrolling**.
- **Stage Manager and Split View:** each document can open in a window of its own (a scene per document), so three or
  four can be on screen at once; dragging a passage from one window onto another links them.
- **Drag and drop between apps** is limited to dropping out: a quotation dragged into Mail or Notes arrives as text
  with its citation, as Copy with citation makes it. Nothing dropped into the app becomes evidence (see To decide).

### Keyboard and trackpad

The desktop's shortcuts where they make sense: ⌘F to find, arrow keys and page keys to move, ⌘[ and ⌘] between
documents, ⌘↩ to confirm the card in view, Esc to close. Holding ⌘ shows them (the system's shortcuts sheet). The
pointer changes over cards, grips and handles, as on the desktop.

### Review tables and the chronology

- **Review tables:** the grid with its headings kept in view, a cell tapped or clicked for its quotation in a popover,
  confirmed or rejected there or with the keyboard.
- **Chronology:** a timeline that pinches between years, months and days.

## Feature by feature

| Feature | Phone | Tablet | Desktop only |
|---|---|---|---|
| Pairing, verification, removing a device | Pair by QR | Pair by QR | Showing the QR; verifying teammates |
| Inbox of things to decide | Yes | Yes | |
| Confirm or reject findings, facts, answers, who's-who entries | Yes, one card at a time | Yes | |
| Write a finding, add a fact to the chronology | From selected words | From selected words | About a whole document; editing quotations |
| Highlights, comments, threads, resolve | Yes | Yes | |
| Areas and numbered points | Yes | Yes, with the Pencil | |
| Tags on highlights | Yes | Yes | |
| Passage links | Make and follow | Make by drawing, follow | |
| Boards | Read | Read and lay out, beside the document | |
| Side by side | Two passages | Two documents, or more in windows | |
| Highlights tab, chronology, who's who | Read and filter | Read, filter, edit facts and entries | Merging people, matching addresses |
| Review tables | Decide cells | Decide cells, read the grid | Setting up tables, questions, exports |
| Documents | PDF, Word, Excel, PowerPoint, email, pictures; scans as the desktop read them | The same | Folders on a computer; OCR; transcripts |
| Video and sound | Play, see captured frames | Play, see captured frames | Capturing frames, speech transcripts |
| Documents with a password to open | Enter the password | Enter the password | |
| Ask the assistant | Yes; a desktop answers | Yes; a desktop answers | Running the model |
| Search | Findings, facts, highlights, comments, people | The same | Every document's words, by words or meaning |
| Automated checks, splitting files, exports, settings, the full audit log | | | Yes |

## Security and privacy

- **App lock:** Face ID, Touch ID or the device passcode on opening and after five minutes away (a workspace policy
  can shorten it). The app's picture in the app switcher is blurred.
- **Screen capture:** Android blocks screenshots of document pages when the workspace asks it to (FLAG_SECURE); iOS
  cannot block them, so the app blurs pages while the screen is recorded or mirrored, when the workspace asks.
- **At rest:** the store and the cache are encrypted, kept out of backups, and deleted on sign-out, on removal of the
  device or the member, and after 30 days without reaching the server (a policy can shorten it).
- **Managed devices:** the app reads managed configuration (Intune, Jamf, Workspace ONE) for the server address, the
  lock timeout, Lock Screen privacy and whether copying out is allowed, so a firm can deploy it without each person
  typing anything.
- **The audit log names the device** on every entry it makes, as it names a computer today.
- **What leaves the app:** only what the person copies or drags out, as on the desktop. No analytics on content, no
  crash report that carries document text.
- **Export compliance:** the apps use standard encryption; the App Store and Play Console declarations say so.

## What changes elsewhere

- **The engine split** into a `core` package and Node-only parts, with the desktop's tests unchanged and passing.
- **Server:** a device that joins with a member's one-time device token; push token registration and the content-free
  wake; a flag on a queued message saying its sender cannot run it.
- **Push gateway:** a small service run by the publisher, holding the APNs and FCM credentials, keeping nothing.
- **Desktop:** **Add a phone or tablet** (the QR code and the one-tap verification); **Answer questions sent from my
  phone**; saving OCR word positions beside the OCR text version in `_CiteSeal`; devices listed with their kind.
- **App registrations:** Dropbox and OneDrive mobile redirect URIs (`citeseal://oauth/callback` and universal links).
- **Manual:** a chapter for the apps, and the teams chapter's computers and verification, when the apps ship.

## Phases

Each phase ships to a TestFlight and Play internal-testing group first, and is done when its last line holds.

1. **The core and pairing.** The engine split; the apps pair by QR, sync the chosen projects, and show findings, facts
   and threads read-only. Done when a phone shows the same findings, with the same checks passing, as the desktop it
   was paired with, for every project in the repository's test data.
2. **Deciding and answering on the phone.** The Inbox with swipes and haptics, threads and replies, push through the
   gateway, offline outbox, app lock. Done when a finding proposed on a desktop can be confirmed from a locked phone's
   notification in under ten seconds, with the audit entry naming the phone.
3. **Reading and marking.** Documents from Dropbox and OneDrive with fingerprints checked, native pages, highlights,
   comments, tags, links, areas, points, facts from selected words; the tablet's three-column layout. Done when a
   highlight made on the tablet and one made on the desktop on the same words are the same record, and every document
   in the test data opens or says why not.
4. **The tablet's depth.** The board beside the document, dragging words onto it, the Pencil (stroke to highlight,
   boxes, drawn links, Scribble), side by side, multiple windows, keyboard shortcuts, review tables. Done when a
   reader can build a board of twenty passages from three documents without touching the desktop.
5. **Asking.** Questions queued to a desktop, live steps, the Live Activity, **Answer questions sent from my phone**.
   Done when a question asked on a phone is answered by a desktop with the lid closed and the app in the menu bar.
6. **Android phones and tablets**, with Material's adaptive layouts and stylus input, from the same code.

## To decide

- **Pairing without a server:** a phone and a desktop on the same network, the desktop relaying its own projects,
  for people who work alone. It helps solo users; it is a second way for every feature to arrive.
- **Capturing evidence with the phone:** photographing paper documents at a site with the document scanner, hashed
  and signed on the device at the moment of capture, with its time and place. Valuable in the field; it is the one way
  the app would add a document rather than read one, so it needs its own design for where the file lives.
- **Searching every document's words on the tablet:** an index on the device, built from the documents kept offline.
- **Vision Pro:** the iPad app runs there unchanged; nothing is designed for it.

## Risks

- **The same words on every device.** pdf.js on a phone must read exactly what it reads on a desktop. The first spike
  runs the core's PDF reader on an iPhone against every PDF in the test data and compares the text byte for byte.
- **Memory on a phone.** A 1,000-page exhibit volume must open without reading all of it: pages are read and drawn as
  they come into view, as the desktop's viewer does, and the core reads a page at a time.
- **The App Store and the AGPL.** The desktop app is AGPL. Apple's terms have conflicted with GPL licenses before. The
  publisher, as copyright holder, can release the store builds under its own terms, but contributions from others
  would then need a contributor agreement. Decide before any outside contribution lands in shared code.
- **A desktop to answer.** Asking from the phone depends on a desktop being on. The app must say so plainly, never
  look as if it is thinking when nothing is.
- **Cloud provider approval.** Dropbox limits linked accounts until an app is approved for production, and some
  Microsoft tenants allow only verified publishers; the mobile redirect URIs go through the same reviews.

## How we will know it works

- The share of proposed findings decided on a phone or tablet, and the time from proposal to decision.
- How many highlights and board cards are made on tablets.
- Questions asked from phones, and how many waited for a desktop more than a minute.
- Crash-free sessions above 99.5%, and no difference between devices in any quote check, ever.
