<p align="center"><img src="docs/brand/citeseal-logo.svg" alt="CiteSeal" width="300"></p>

# CiteSeal

A desktop app (Electron) in which a team creates review projects, points them at folders on this computer or in Dropbox or OneDrive, and has an AI assistant read the documents and propose findings with verbatim citations.

**Using the app?** Read the [user manual](docs/manual/README.md). It lives in this repository and is updated with the app.

## Run

```bash
npm install
npm run dev        # development, with hot reload
npm run build && npm start   # production build
npm test           # unit tests
npm run typecheck
npm run lint       # ESLint
npm run format     # Prettier, over the whole repo; format:check only reports
# a pre-commit hook (husky + lint-staged) runs ESLint --fix and Prettier on staged files and stops the commit on an ESLint error it cannot fix, then type-checks the project (about 7 seconds) and stops the commit if that fails; npm install sets it up
```

## First-time setup (in the app, under Settings)

1. **AI models** – add one or more endpoints. Claude uses the Anthropic API (key stored encrypted, or `ANTHROPIC_API_KEY`). Any OpenAI-compatible endpoint (Azure OpenAI, vLLM, Ollama, an internal gateway) can be added with its base URL; the model must support tool calling. Each profile carries a free-text data-handling note (for example "ZDR addendum signed") that is written to the audit log with every model call. The app records that note; it cannot verify it.
2. **Cloud storage** – a release built with CiteSeal's own registrations (see below) signs in to Dropbox and OneDrive with no setup, and can complete a Box sign-in through a sign-in service. Otherwise each provider needs an app registration your organization owns, with redirect URI `http://localhost:47823/oauth/callback` and permission to read files and to add them (the app adds only copies it makes itself, in its `_CiteSeal` folder):
   - Dropbox: scoped app with `files.metadata.read`, `files.content.read`, `files.content.write`, `account_info.read`.
   - OneDrive: Entra ID app, "Mobile and desktop" platform, delegated `Files.ReadWrite.All`, `User.Read`, `offline_access`.
   - Box (hidden in the app for now: `OFFERED_CLOUD_PROVIDERS` in `src/shared/types.ts` leaves it out of **Settings › Cloud storage**; Box connections made earlier keep working): Custom App with OAuth 2.0 user authentication and "Read and write all files and folders" (client secret required).

## App registrations built into a release

Dropbox and OneDrive issue tokens to a desktop app from its client ID alone (the sign-in uses PKCE), so a build can
carry CiteSeal's own registrations and people can connect without registering anything.

Box requires a client secret, which cannot be shipped in an app. A build can instead carry the address of a sign-in
service that holds the secret (`MAIN_VITE_BOX_SIGNIN_URL`, repository variable `BOX_SIGNIN_URL`; CiteSeal Cloud
offers one at `https://cloud.citeseal.org`). The app asks it for the Box client ID (`GET /oauth/config`) and sends
the token step through it (`POST /oauth/box/token`), for the first sign-in and for each renewal. This is the one
case where the app contacts CiteSeal Cloud without the user having joined a workspace there, and it happens only
when a person presses to connect Box this way or such a sign-in is renewed: not at startup, and never when the
organization's own Box client ID is set. Box access and refresh tokens pass through that service; file content does
not. Without the variable, Box always uses the organization's own registration.

- Register one app with each provider, as in the list above. For OneDrive choose "Accounts in any organizational
  directory and personal Microsoft accounts".
- Give the client IDs to the build as `MAIN_VITE_DROPBOX_CLIENT_ID` and `MAIN_VITE_ONEDRIVE_CLIENT_ID`. In GitHub
  Actions they are read from the repository variables `DROPBOX_CLIENT_ID` and `ONEDRIVE_CLIENT_ID`; locally, put
  them in `.env.local`. They are public identifiers, not secrets.
- A build without them behaves as before. An ID entered under Settings > Cloud storage always wins over the
  built-in one, and each connection remembers the registration it was made with, so changing the setting later
  does not break sign-ins that already exist.
- Before wide use: Dropbox limits an app to a small number of linked accounts until it is approved for
  production, and Microsoft tenants that restrict user consent only allow apps from a verified publisher.

## How the evidence guarantees work

- **Files are never changed** – connectors implement no write operations and every request they make passes through an allowlist of read endpoints (`src/main/connectors/types.ts`); the agent's tools reach storage only through them. One separate module (`src/main/connectors/derived.ts`) can create a new file in the app's own `_CiteSeal` folder for a document the app derived, and nothing else: its requests pass their own check, which refuses overwrite, rename, move and delete. The OAuth scopes therefore include write, because providers offer no add-only scope (`tests/derived.test.ts`).
- **Scope** – a project source is one folder; listing, search and reads outside it are refused.
- **Acquisition** – a document is stat'ed, fetched (a cloud file streamed to disk a piece at a time, a file in a folder on this computer read whole), SHA-256 hashed and checked against the provider's own hash (Dropbox content hash, Box SHA-1, OneDrive SHA-256/SHA-1). By default the bytes are held in a working folder only while a review step runs, then deleted; `EvidenceStore.ensure` fetches them again when needed and refuses anything that no longer matches the recorded SHA-256. With "keep sealed copies" on, they are also stored read-only under their hash and re-hashed on every read. OneDrive for Business reports only `quickXorHash`, which is recorded but not yet recomputed.
- **Large files: two paths** – `acquisitionRoute(name, size)` in `src/main/connectors/types.ts` decides how a file is acquired. Up to `IN_MEMORY_LIMIT` (200 MB) every file may be read whole as a Buffer, and everything that reads it (`readVerified`, `text`, the viewer, speech) reads it whole; a cloud file is nevertheless streamed to disk as it is acquired when its connector implements `Connector.downloadStream` (Dropbox, OneDrive and Box each as one streamed HTTP response), so the download is never held whole in memory, while a file in a folder on this computer is read whole as before. Over that limit, a file is acquired only if its extension is in `LARGE_FILE_KINDS`, up to `LARGE_FILE_LIMIT` (50 GB, the largest Outlook data file Outlook makes); everything else is refused with `refusalText`. `LARGE_FILE_KINDS` holds the Outlook data files (`.pst`, `.ost`, below); video and sound are left out because the viewer and the speech reader take the whole file. A streamed file (every cloud download, and a large Outlook file from a folder on this computer) goes into `evidence-incoming/`, with its SHA-256 and the provider's hash (`Connector.hasher`: an incremental Dropbox content hash, SHA-1, SHA-256) worked out as it goes; the free space is checked first (the file's size plus 512 MB), the stream is capped at the limit its route allows (the in-memory limit for a small cloud file, the large limit for an Outlook file) so a source that said a smaller size cannot slip a larger file past it, and the file is renamed to its SHA-256 in `evidence/` (or `evidence-working/` when copies are not kept) only once the hashes match, otherwise deleted, so a failure leaves nothing and a retry starts clean. `ensure` fetches a working copy again the same way: streamed for a cloud file or one too large for memory. A folder on this computer does not hash a file over 200 MB when it lists it; streaming it checks that its modification time and size are those it was listed with, before and after. `readVerified` refuses a record over the in-memory limit (`TooLargeForMemory`). A reader that works from disk calls `await evidence.ensure(rec)`, `evidence.hold(rec, true)`, then `const file = await evidence.verifiedPath(rec)` and opens `file` read-only (`fs.promises.open(file, 'r')`), reading what it needs where it needs it, and `evidence.hold(rec, false)` when done. `verifiedPath` hashes the copy from disk before handing it over and remembers the check for as long as the file's inode, size, modification and change times stay the same, so a 20 GB file is hashed once while it is in use rather than at every read; a working copy fetched again, or any write to the file, has it hashed again. To give a reader large files, add its extensions to `LARGE_FILE_KINDS`, and make sure every screen and tool that opens that kind goes through `verifiedPath`. Tests set `evidence.limits` (and `evidence.freeBytes`) to try this with a few bytes (`tests/largeFiles.test.ts`).
- **Outlook data files (`src/main/email/pst.ts`)** – a `.pst` or `.ost` is one document, a mailbox read like an `.mbox` (`unit: 'message'`, a page a message), opened by path with pst-extractor (MIT) and read a piece at a time, for every size, so there is one code path: `EvidenceStore.readText` sends it to `readOutlookFile` instead of `extractPages`, which holds the record, takes `verifiedPath`, and calls `readPst(file, name, { onProgress, limits })`; `readVerified` is never called on it, and `tests/pst.test.ts` spies on it to make sure. The walk is fixed (folders depth first in the file's order, each folder's items before its subfolders, items in contents-table order, search folders skipped), so message *n* is the same item for the same file; each page is the headers (`Item:` and kind lines for appointments, contacts, tasks, notes), a `Folder:` line and the attachments, then the body (plain, else `htmlToText`, else `rtfToText`). Rows a folder lists with no item behind them (an `.ost` lists items it has not downloaded) are counted, not read. `readPst` returns each message's attachments (listed, never read) and its place in the file (`PstLocator`: subfolder indexes and contents-table row); `readOutlookFile` keeps both beside the copy as `<sha256>.mailbox.json`, which `mailboxListing` (viewer, `open_document`, `open_attachment`) reads, and `pstAttachment(file, name, part, at)` goes straight to the message to read one attachment's bytes (without `at` it walks to message *m*). `EvidenceStore.unpacked` is the one place an attachment is taken from an email, so `emailAttachment` and `ensure` re-extract a PST's attachment from the copy on disk and check its SHA-256 as for any email. The caps are `PST_LIMITS` (50,000 messages, 20,000 characters of a body, 50 million characters in all; `evidence.pstLimits` overrides them in tests) because the text pipeline holds a document's text as one `ExtractedText.pages` array: it is one JSON file beside the copy, parsed whole, sent whole to the document screen, indexed page by page in SQLite and cut into passages for search by meaning. Whatever a cap leaves out is said in the message cut and on a last page ("About this mailbox"). pst-extractor keeps named-property ids in a map shared by every open file, so all PST work runs one file at a time through `withPst`; a long reading yields to the event loop every 25 items but runs in the main process, and is not resumable (OCR's `kept` pages have no counterpart; a stopped reading starts again). Its progress is an `OcrJob` with `counting: 'messages'`. Large files elsewhere: `viewDocument` checks the copy with `verifiedPath` and never reads it; search reads a large file only when `acquisitionRoute` streams it; the project move (`move.ts`) matches a large record by the provider's hash over the copy on disk, or by streaming the candidate and hashing it, never by `download`; the document export skips reading a large original (it is never a PDF); `fileOf` is reached only for video and sound, which are never large. The document screen shows a mailbox of more than `MAILBOX_WINDOW` (200) messages that many at a time (`ViewerEmail.tsx`). The installer leaves out pst-extractor's 46 MB of sample files (`electron-builder.yml`); `tests/pst.test.ts` reads them from `node_modules` and is skipped without them. A mailbox longer than `MAILBOX_WINDOW` (200, `src/shared/mailbox.ts`) reaches the document screen a stretch at a time: `viewDocument` takes `messagesFrom`, sends `sections` with a place for every message but text only for the stretch, the stretch's thread and attachments, and `ViewedDocument.mailbox` with the whole mailbox's counts for its bar (worked out once per file and remembered); `useViewedDocument.showStretch` asks for another stretch, and every reload asks for the one on screen. Who wrote to whom keeps each document's parsed messages (`sourceMessages`, people-independent) in memory against a stamp of its text, and fetches a document's pages from the search index only when they are not already parsed from that indexing.
- **Access records** – every read of a document goes through `EvidenceStore.open`, which writes an `evidence.access` entry with the user, the model and its endpoint, and the computer's name and addresses. New code that reads evidence (retrieval, indexing) must use it. The public address comes from `https://icanhazip.com` (Cloudflare) by default (`src/main/publicIp.ts`): set `CITESEAL_PUBLIC_IP_URL` to another HTTPS service that returns the address as text or as JSON with an `ip` field, or to `off`. It is skipped for reviews that use a private model and only local folders, and `clientPublicIp` is null whenever it is off or unreachable.
- **Derived documents** – a file read by OCR gets a plain-text version stored as evidence with `derivedFrom` pointing at the original; opening it also logs an access to the original. On request (`makeSearchablePdf`), a scanned PDF also gets a searchable copy (`method: 'ocr-pdf'`): the kept words laid over its pages as an invisible text layer, made again exactly from them when its copy is gone.
- **ZIP archives** – `extractPages` reads a `.zip` (by extension only: Office files are ZIP containers and keep their readers) through `src/main/forensics/zip.ts`, which reads the central directory itself rather than through jszip, because jszip refuses a whole archive when one file in it is encrypted and trusts the sizes an archive states. Sizes, encryption, the counts and the overlap of files' data are checked before anything is inflated; each file is inflated on its own with `maxOutputLength` set to its stated size and checked against its CRC-32. The archive's text is the listing; as it is read (`EvidenceStore.readText` passes `archive.onFile`), each file becomes a derived record (`method: 'archive-entry'`, `part` = its path in the archive, `fileRef` = `derived:<archive id>:archive-entry:<path>`), found again by archive id and path so reading twice makes no duplicates. `ensure` unpacks a missing copy from the archive again (`unpackByPath`) and checks its hash; entries are never queued for `_CiteSeal` (`queueDerived`) and `fetchShared` is not asked for them. `standsAlone()` in `src/shared/parts.ts` is what treats an entry as a file of its own (search's `keepRecorded`, review-table rows, labels, read again, searchable PDF); `readFolders` in `search.ts` reads each entry of an archive it reads into the index, and nested archives in turn up to `MAX_ARCHIVE_DEPTH`.
- **WhatsApp chat exports** – `src/shared/whatsapp.ts` (pure, used by both processes) parses an export: `recognizeChat` decides from the text alone whether a `.txt` is one (first line a message line, at least `MIN_CHAT_MESSAGES` in one line form, 90% of date-led lines matching, one sender at least, dates that do not contradict each other), and `parseChat` gives each message as offsets into the text (stamp, name, words, attachment), never a rewritten copy. The date order (`DateOrder`) is decided once per file and is `'unknown'` when the file gives no evidence; `day` is then left out and dates stay as written. `extractPages` cuts a recognized `.txt` with `chatSections` (the same greedy rule as `splitSections`, a message at a time, so a chat read as plain text before keeps its cut points wherever no message crossed one); anything else reads exactly as before. There is no stored flag: a chat is recognized from its text wherever it matters — `viewDocument` (`ViewedDocument.chat`, with the files the chat names that the same archive or folder holds), `open_document`'s `chat_note`, and who wrote to whom, where every `.txt` is a `'chat'` source whose messages (none for ordinary text) are cached by `messagesOf` like a mailbox's. Chat parties are names, not addresses; `phoneKey` makes a phone number one key however spaced. The document screen (`ViewerChat.tsx`) parses each section itself with the file's order and line form, draws every character once, and lays out `CHAT_WINDOW` (20) sections at a time through the Viewer's mailbox stretch logic (`stretchAt(page, size)` in `src/shared/mailbox.ts`); all sections are sent, as for any text.
- **Search index** – the words of every document read are kept in `citeseal.db`, in an FTS5 table of pages (`text_page`) beside one row per file (`text_file`: the version read, the document, or why it has none), by `src/main/fullText.ts`. FTS5 only narrows the pages; `search.ts` checks each candidate against the exact terms (phrases, `*` inside a word, accents), so the index never decides what matches. Only the newest version of each file is kept; a file gone from the folders is marked gone so its record is not taken back in. The automated checks (`crossCheckFiles` with `download`) walk every source, download and record each new or changed file, and fill the index; the comparison keeps what it works out from each document in `doc_features`, by fingerprint, so a later check downloads nothing unchanged. Each project's rows go with **Delete the search text** and with the project.
- **Annotations** – a highlight is a page plus exact words, checked against the stored text like a citation (`src/main/annotations.ts`); the viewer finds the words again in the rendered page, so nothing depends on coordinates. A text document is "frozen" into a PDF by the app's own print engine (`src/main/print.ts`), recorded with `derivedFrom.method = 'frozen-pdf'`; marks on it carry an `origin` pointing at the same words in the original. Exporting a PDF's comments (`exportDocumentReview`) draws the marks into the original's pages and lays a real PDF annotation over each (`src/main/forensics/pdfAnnotations.ts`): `/Highlight` with `/QuadPoints`, `/Square` for areas, `/Text` notes for points and replies (`/IRT` threads), each with its comment (never the quoted words), author and date; notes are placed beside their mark as the page is shown, whichever way it is turned. The drawn mark is the record, since an annotation can be changed or removed by whoever opens the file; a marked annotation's appearance paints nothing, so the mark is not painted twice. The numbered tags and the review pages after them are drawn as before.
- **Passage links and boards** – a passage link (`src/main/passages.ts`) joins two highlights by id, never bare words, so each end is already checked; links to a removed highlight go with it (`annotation.remove` counts them). A board (`src/main/boards.ts`) is a list of cards: an excerpt holds only a highlight's id, a note its own words, a group a box; the screen sends the whole list on each change (`saveBoard`), and the log records what changed (`boardChanges`), with a note's words. Both reach teammates as `passageLink` and `board` attachments; the last board saved wins. A highlight's `tags` are cleaned by `src/shared/tags.ts`.
- **Citations** – a finding, or a fact in the chronology, is stored only if each quoted passage appears verbatim (ignoring whitespace) on the cited page of the stored text (`src/main/quoteCheck.ts` for facts). The assistant's findings and facts start as *proposed*; a person confirms or rejects them. A fact's date is kept as precisely as the documents give it (`2019`, `2019-03`, `2019-03-04`, `2019-03-04T14:30`), so dates sort as text (`src/shared/chronology.ts`); facts reach teammates as a `fact` attachment on `fact.*` log entries, like findings. Who's who (`src/shared/people.ts`, `src/main/people.ts`) joins facts to people by name: an entry's name and other names are unique in a project among entries not rejected, and the assistant's entries must contain every name they give in a checked quote; entries travel as a `person` attachment on `person.*` entries.
- **Export** – `exportProject(projectId, 'pdf' | 'json')`. The PDF is plain HTML built by `src/main/report.ts` and printed by the same engine as frozen copies. Models come from the project's `model.request` entries, not from current settings. `src/main/policyPages.ts` fetches each known provider's `policyUrl` and `termsUrl` at export time (the only network request the export makes), records a SHA-256 of the response and keeps the page's main text; every fetch is a `policy.snapshot` audit entry, and `project.export` records the file's SHA-256.
- **Audit log** – `audit.jsonl` is append-only and hash-chained; it records user actions, every tool call the model made, and which endpoint and model served each response. "Verify chain" recomputes it.

## Layout

- `src/main` – the shell (`index.ts`) and the engine (`engine/`), see below: `store`, `audit`, `evidence`, `extract`, `speech`, `oauth`, `connectors/`, `models/` (provider adapters), `agent/` (tools, loop and compaction), `api` (IPC handlers and permissions).
- `src/main/engine/` – the app runs as two processes. The engine (`engine/index.ts`, an Electron utility process built as `out/main/engine.js`) is the backend: it alone opens the data folder (database, evidence, audit log, `secrets.json`), holds decrypted keys, runs the assistant with its tools and model clients, and answers every call the screens make (`createApi`). The shell (`src/main/index.ts`) keeps the windows, checks each call (`apiArgs.ts`) and forwards it, and does for the engine only what needs Electron: dialogs, notifications, printing to PDF, resizing pictures, playing and decoding media, and hearing speech. `engine/contract.ts` lists everything the two say to each other; it is plain data over `rpc.ts`, so the engine does not depend on where the shell is. `tests/engine.test.ts` runs the engine against a stand-in shell joined only by cloned messages. Saved keys are encrypted by the engine with one key it keeps in the system keychain itself (`keychain.ts`, through `@napi-rs/keyring`: Keychain on macOS, Credential Manager on Windows); keys saved by earlier versions with Electron's `safeStorage` are read through the shell once and written again, and the shell's `safeStorage` is still used if the keychain cannot be reached from the engine. The shell also keeps the tray (`tray.ts`): closing the window or quitting from the app menu (`before-quit`) hides the windows and the Dock icon, and the app keeps running in the menu bar or notification area until "Quit CiteSeal" there, a sign-out or a shutdown ends it; a run with `CITESEAL_DATA_DIR` set quits as asked, so automation can close it, and a second launch brings the window back (a single-instance lock, skipped when `CITESEAL_DATA_DIR` is set). The engine is still a child of the shell, so quitting stops it; keeping it running with the app quit would mean starting it as its own service, and doing the Electron-only jobs above without the shell.
- `src/main/agent/host.ts` – the line between the assistant's loop and the app. The loop (`executeTurn` in `agent/loop.ts`) is given a `TurnRequest` and reaches the store, the audit log, the tools and pictures only through an `AgentHost`; both carry plain JSON data, so a transport can later sit between them and the loop can run in a process of its own (for example a server that answers in the background). An `AgentRunner` starts a message and returns a handle to wait on or cancel; `inProcessRunner` is the only one today, and `localHost` is the host made from the app's own objects. Code the loop needs from the app goes on `AgentHost`, not in an import (`tests/agent.test.ts`, "agent runner boundary").
- `src/main/agent/compact.ts` – what happens when a session outgrows the model. `chat.turns` is append-only and is never trimmed: a `summary` turn marks where the model wrote a summary, and `modelTurns()` gives the loop the conversation as the model is sent it (the latest summary as the opening message, then what follows). Providers take `ModelTurn[]` and never see a summary turn. The whole view is summarized with no recent turns kept, because Claude's thinking blocks are refused after edited history. The thresholds are in `compactAt()`; a provider's own "too long" error (`isContextOverflow()` in `models/index.ts`) triggers the same path. What the model is sent after a summary is built by `modelTurns()` from three parts: the model's summary, a `ledger` the app writes from the session's steps and its own records at that moment (`sessionLedger()`, kept on the summary turn), and every earlier message of the reviewer's, taken from the turns themselves. At the first step of an answer the session is summarized at `BETWEEN_MESSAGES_SHARE` of the usual size. A message that is exactly `/compact` (`COMPACT_COMMAND`) is not added to the session: it runs the same summary at once, through the usual run so that queueing, stopping and a shared session's lock all apply. `getChat` returns `context` (tokens used and the summarizing threshold, from `contextUse()`) for the meter in the message box. The `search_conversation` tool (`agent/tools/session.ts`) lets the model search and re-read the turns before the latest summary. Adding a tool changes the request Claude's thinking was written under, so the Anthropic adapter asks again without stored thinking when Claude refuses it.
- `src/main/agent/tools/parts.ts` – the assistant's two tools for a file that holds several documents. `find_document_parts` runs `proposeParts` and only proposes. `split_document` makes parts only once the reviewer has agreed in the session: the first call answers with the exact option to put to them with `ask_reviewer` ("Split into N documents (code)", the code made from the parts given, so changing one asks again), and a later call with the same parts finds that answer in the chat's turns and calls `EvidenceStore.addParts` with `proposedBy: 'assistant'`. The screens' review of a file (`SplitReview.tsx`) calls the same `findDocumentParts` and `splitDocument`; its editing (merge, split at a page, leave out, who proposed each part) is in `reviewParts.ts`.
- `src/renderer` – React UI. Each large screen is a short file that composes its parts: `Project.tsx` with one
  `Project*.tsx` per tab, `Files.tsx` with `FilesSearch`, `FilesList`, `FilesGraph` and `FilesTimeline`,
  `Viewer.tsx` with `ViewerPages` (how pages are drawn), `ViewerSheet` (how a workbook's sheet is drawn) and `ViewerPanel` (what is beside them). State that is
  more than drawing lives in a hook or a plain module beside the screen and is tested there, in a DOM, against a
  stand-in for the main process: `useSessions`, `useViewedDocument`, `usePageTracking`, `useLinkedScroll`, `useFrames`, `useLoader`,
  `viewerMarks`, `fileFilters`. `src/shared/types.ts` – types; `src/shared/api.ts` – the IPC contract.
  A document beside its text version or formatted transcript is the same `DocumentPane` mounted twice by `SideBySide.tsx`
  (`DocumentViewer` in `Viewer.tsx` holds the pair; its state is the screen's own, so Back and Esc leave it). A pane given
  an `Embedded` hides its own back button and draws its details through a portal into the one shared column. Linked
  scrolling is `useLinkedScroll`: the pane being scrolled leads, the other is written once a frame and its own scroll event
  is ignored by the place it was left at. The mapping (page and fraction in one pane to a scroll position in the other, from
  each pane's measured page boxes; whole-document proportion when the page counts differ, as when a long page runs onto two
  pages of a transcript PDF) and the divider's clamping are in `paneLayout.ts`, tested in `tests/paneLayout.test.ts`;
  which versions can be shown is `parsedVersions.ts`. The split is kept in `localStorage` as `citeseal:side-by-side`.
- Every project tab's top is `TabBar` (`src/renderer/src/TabBar.tsx`) inside a `.tab-frame`, with the list in a
  `.tab-scroll` under it: slots for what is shown (`lead`), the filter by words, the other filters, tools, the one
  action and a `⋯` menu (bulk decisions such as confirming every proposed fact go there), then a count line that is
  always at the left (`Tally` says it the same way everywhere), or on the first line when the bar has nothing to filter by
  (Sources). The bar measures its first line and breaks only when it
  does not fit. A tab whose views fill the bar themselves (Files) passes `BarSlots` and portals into them. The build's
  CSS minifier (lightningcss) folds `animation-timeline` into the `animation` shorthand, which Chromium then rejects
  whole: keep a scroll-driven timeline in a rule of its own, as `.tab-frame > .tab-bar` and `.tabs[role='tablist']` do.
- `src/main/forensics/` – the readers of what a file holds. How a scan or picture is read by OCR is split across small modules, each tested on its own: `ocr.ts` (the recognizer and its settings), `pdfpage.ts` (what a PDF page's drawing instructions say about its pictures and its text), `pagekind.ts` (which pages are read by the recognizer and why), `textlayer.ts` (whether a page's own text shows the marks of a poor earlier reading), `layout.ts` (headers, footers and stamps taken out of the words of a read page), `tables.ts` (tables found in a read page's body from where its words sit: rows from words that overlap in height, columns from strips of the page that stay clear of word middles, a block kept as a table only when its columns line up and it is not prose, a caption, a pleading, a letterhead or a transcript; written as Markdown and kept as grids), `readpage.ts` (the page's text made from the reading, that layout and those tables), `imagesize.ts` (a picture's size from its header, to turn pixel boxes into fractions of the page) and `textversion.ts` (a plain-text version's file read back into pages). A PDF that holds several documents (a volume of exhibits) is split in three: `parts.ts` finds where they start and end (exhibit stamps, bookmarks, pages that repeat the same short text, and, weakly, changes of page kind and size, each with its reasons and a confidence; runs of pages with only the file's running line are placeholders), `documentParts.ts` runs it over an original PDF's kept text, bookmarks and page sizes (`proposeParts` for `findDocumentParts`, and the cheap `holdsDocuments` count the document screen's prompt rests on, remembered by fingerprint) and `splitPdf.ts` copies the chosen pages into a new PDF, `searchablePdf.ts` lays a scan's kept words over its pages as an invisible text layer (rendering mode 3, one word to its box), `pdfAnnotations.ts` writes highlights and comments as PDF annotation objects, and `pdfGeometry.ts` maps a place given as fractions of the page as shown through the crop box and rotation for all three. A part is a derived record (`method: 'split-pdf'`, `pages`, `proposedBy`) made by `EvidenceStore.addParts`; it is made again exactly from the file when its copy is gone and reads its text, words and tables from the file's own reading (`EvidenceStore.partOf`), so nothing is read twice. `transcript.ts` puts a court transcript's margin line numbers beside their lines.
- `src/main/spreadsheet.ts`, `xlsx.ts`, `xls.ts`, `ods.ts` – workbooks read into `ReadSheet`s (`SheetBuilder`) and written out as one page a sheet (`sheetPages`); `sheetCells` finds the cells a quotation is in. `xlsformula.ts` is the .xls formula decompiler: it walks a FORMULA, SHRFMLA, ARRAY, NAME, DV or chart BRAI record's tokens (`rgce`, [MS-XLS] 2.5.198) as a stack, BIFF8 and BIFF5, and gives the text Excel writes, or null as soon as anything is unknown, cut short, out of range or left over: the reader then lists the cell as `FORMULA_NOT_READ` and counts it, and never writes a guess. Relative references are read only where it is certain what they are relative to (a cell's own formula, offsets in a shared or array formula); in names, validation rules and charts only fixed ones are. Its function table is Ftab and Cetab, indexed as the specification numbers them (`FUNCTION_COUNT`, `COMMAND_COUNT`). `tests/xls.test.ts` builds workbooks record by record to cover each token and record; no program that writes .xls was at hand, so the only formula Excel itself wrote that the tests read is the one in `fixtures/locked/rc4-cryptoapi.xls`. When what a workbook reads as changes, bump `READER` in `evidence.ts` (so kept text is read again without raising `TEXT_VERSION`, which would set aside every scan's recognized words) and add the extensions to `READ_AGAIN_IF_BEFORE` in `search.ts`.
- `src/main/api/` – the calls the screens can make, grouped by subject. The shared context (`api/context.ts`) is a few stores plus six services (`team`, `access`, `storage`, `models`, `transcripts`, `speechWork`), and each group names the parts of each it uses. `src/main/apiArgs.ts` checks what every call carries before it runs; a new method needs an entry there (a compile error says so) and, if it changes nothing, one in `API_READS`.
- `server/protocol` – what the app and a workspace server agree on; imported by both (see "The protocol, in one place").
- `docs/code-audit.md` – the readability audit dossier (2026-12-06): measured hotspots, ~90 findings with file:line evidence, and a suggested tackling order. The measuring script and raw rankings are in `docs/code-audit/`.

### What the app keeps on this computer

In the data folder (`~/Library/Application Support/citeseal/data` on macOS):

- `citeseal.db` – projects, findings, evidence records, highlights, file labels, settings and sync bookkeeping, in
  SQLite through Node's built-in `node:sqlite` (no native module). Each list is one row per item (`item`, keyed by
  kind and id, with its position); everything else is one row per key (`value`). `Store` reads it whole into memory
  at start, and each save writes only the rows that changed, in one transaction (WAL, 5 s busy timeout). A `db.json`
  from an earlier version is imported on first start and kept beside it as `db.json.imported-<date>`.
  Sessions are the exception to reading it whole: each turn is a row of `turn` (session id, position, a SHA-256
  of its JSON, the JSON, its role), read when a session is opened. `saveChat` writes only the turns whose hash
  changed, which for a growing session is the new ones at its end. A turn's hash is remembered by the turn object,
  so a turn already saved or loaded is not serialized again; this rests on turns never being changed in place, and
  they are frozen so that code which tries fails at once. Change a turn by putting a new object in its place.
  `turnsBeforeSummary` reads only the rows before a session's latest summary, for `search_conversation`. `secure_delete` is on, so a deleted session's text is
  overwritten in the file. A `chats/<id>.json` from an earlier version is imported on start and then removed.
- `audit.jsonl` – the hash-chained audit log, append-only.
- `evidence/` – sealed copies by SHA-256. `evidence-working/` – working copies, deleted when no review step needs them. `evidence-incoming/` – a file while it is streamed in (every cloud download, and large Outlook files); there only then, and removed at each start. `shared/` – each shared project's replicated log. `index/` – the search index.
- `secrets.json` – API keys and sign-ins, encrypted with the OS keychain.

Scripts that prepare a copy of this folder (`scripts/screens`, `scripts/demo-video`) read the database with
`scripts/lib/appdb.mjs` and hand their edited copy back as a `db.json` for the app to import.

## Workspace server (`server/`)

A relay that lets a team share projects. It stores **only encrypted project logs and encrypted conversations**, and
holds no key that can read them: each project has a key that exists only on its members' computers. It also keeps
an account directory (names, roles, each computer's public keys, who is in which project).

### Install

```bash
cd server
./install.sh --domain review.example.com     # a small VM in your VPC, reached over HTTPS
./install.sh --local                         # a trial on this computer, http://localhost:8787
```

The script needs only Docker. It writes `.env` with a random database password, starts Postgres, the server and a
web server (Caddy) that obtains and renews the HTTPS certificate by itself, and prints a one-time **owner invite
link**. Paste that link into the desktop app under Settings > Workspace server. For `--domain`, point the name at
the machine first and leave ports 80 and 443 reachable.

- **An invite link opens the app.** The relay's page at `/join` (`server/src/routes/join.ts`) reads the whole address in the browser, the part after the `#` included, and makes Open in CiteSeal an address of the app's own kind, `citeseal://join?link=<the link, percent-encoded>` (`src/shared/inviteLink.ts`). The installed app registers the `citeseal` scheme (`protocols` in `electron-builder.yml`, and `setAsDefaultProtocolClient` at start; a copy run from source or with `CITESEAL_DATA_DIR` does not, but can be started with such an address as an argument). The main process checks the address, keeps the link for a window that is not listening yet, and tells the window (`invite-link`); the link is filled in on the welcome's first screen or under Settings › Workspace server and joined with only when the person presses the button. The page sets its own `Content-Security-Policy`, naming its one script and its style by hash, because a host such as CiteSeal Cloud's Worker gives pages without one `default-src 'none'`. The link format itself, `#token` or `#token.key`, is unchanged.
- **People** join with one-time invite links created in the app (Settings > Team). No passwords, no identity
  provider. Each computer proves who it is by signing every request with its own key.
- **Single sign-on is optional.** Set `OIDC_ISSUER` and `OIDC_AUDIENCE` in `.env` and run `./install.sh` again;
  invited people can then join with your identity provider instead of a link. The app registration needs the
  redirect URI `http://localhost:47823/oauth/callback` under "Mobile and desktop".
- **Lost every owner computer?** `docker compose run --rm server node src/index.ts new-owner-invite`.
- **Back up** the `harness-db` Docker volume. Without the members' computers the backup is unreadable, by design.

### DigitalOcean

- **App Platform, one click.** `.do/deploy.template.yaml` backs the
  [Deploy to DigitalOcean](https://cloud.digitalocean.com/apps/new?repo=https://github.com/CiteSeal/CiteSeal/tree/main)
  button: one service built from `server/Dockerfile` and one development Postgres. The managed database signs its
  certificate with its own authority, passed in as `DATABASE_CA_CERT`; `poolOptions` in `server/src/db.ts` then
  verifies against it and drops the `sslmode` from the address. The owner invite link is in the app's runtime logs.
  The template's `repo_clone_url` and `branch` must match the button's URL.
- **A droplet.** `server/deploy/digitalocean-droplet.sh` is user data for a new Ubuntu droplet: it installs
  Docker, clones this repository to `/opt/citeseal` and runs `install.sh`. With no `DOMAIN` set it uses
  `<address>.sslip.io` so that Caddy can still obtain a certificate.

Neither path has been run end to end against a real DigitalOcean account yet.

### How it works

- **Keys.** Each computer makes a signing key pair (Ed25519) and a key-agreement pair (X25519); the private halves
  never leave it. A project key (AES-256-GCM) is made by the computer that creates the project and reaches other
  computers "wrapped" to their public keys (`src/main/e2e.ts`).
- **Verification codes.** Before a project key is handed to a computer, a person confirms that computer's
  12-digit code out of band. The code is derived from its public keys, so a server (or anyone in the middle)
  cannot substitute a computer of its own.
- **The log.** A shared project is an ordinary local project whose audit entries are also published, encrypted and
  signed, and into which teammates' entries are replayed (`src/main/share.ts` and `src/main/share/`: `core` for keys and trust, `replica` for the log, `chatCopies` for conversations, `live` for what arrives while people are online). Entries that change what the team
  sees carry the object with them, so findings, evidence records and the project's name and folders are rebuilt
  identically on every computer.
- **Dropbox shared folders.** Each member opens a shared project's folders with their own account, and a Dropbox
  shared folder can be mounted at a different path in each member's Dropbox (and may give them different file ids).
  A Dropbox source therefore carries an `anchor` (the shared folder's id, which is its namespace id, and the path
  inside it, from `get_metadata`'s `sharing_info`). Each computer looks it up with its own token (`ns:<id>/…`) and
  keeps what it found in `db.sourceRoots`, which `source.root` is replaced with on that computer and nowhere else
  (`src/main/api/sourcePlaces.ts`, run after each refresh; the replica keeps it when a teammate's copy of the
  project arrives). Evidence records carry `inFolder`, the file's path inside the project folder, so a teammate whose
  Dropbox does not know the recorded id finds the file by place (`EvidenceStore.statAgain`); the SHA-256 check is
  unchanged. A source shared before anchors existed is anchored by the first owner or reviewer whose account still
  opens it by id (`source.anchor` in the log). A Dropbox source this computer has not found carries
  `unreachable` (local only, never published; set from the moment a teammate's copy of the project arrives until
  `placeAll` finds it). Nothing reads such a folder: the assistant's tools (`sourceById`), acquisition,
  `EvidenceStore.ensure` unless a copy is kept, project search, the file list and the `_CiteSeal` copies all refuse or
  skip it, so another member's path is never tried in this account. In a shared session the runner's own Dropbox is
  used for an anchored folder it has found; other folders still use the starter's sign-in, at the starter's `root`.
  Not yet checked against two real Dropbox accounts: whether members see the same file ids, and how `ns:` paths
  behave in team spaces.
- **What the server guarantees.** Only a member's own computer can add to a project, and the log is served in
  arrival order with a hash chain the desktops recompute. A server that drops, reorders or alters an entry is
  caught and nothing from that point is accepted.
- **What moved to the desktops.** The server cannot read a finding, so it cannot check its quotes. The author's
  desktop does, as it does locally; teammates accept entries that decrypt with the project key and carry a member
  computer's signature. Viewers' computers can publish, but nothing they publish changes what the team sees.
- **Removing someone** stops the server giving them anything new. They keep what they already downloaded; project
  keys are not yet re-issued on removal.
- **Live messages.** Typing notices and the assistant's answer as it is written go from the author's computer, encrypted with the project key, through `POST`/`GET /projects/:id/live` (server-sent events) to teammates who are connected. They are never stored. The hub is in memory in one server process (`LiveHub` in `server/src/app.ts`); several processes need a shared one.
- **Shared sessions.** A session's starter can open it to the project's owners and reviewers (`PATCH /chats/:id`).
  Every message goes into a queue on the server (`/chats/:id/messages`, encrypted with the project key). The app
  that holds the session's lock (`/chats/:id/lock`, a 60-second lease renewed every 20 s; one request waits at most
  10 s and the app asks again for up to 30 s) takes one message (`/queue/take`), runs the model, and saves after every
  step with the lock token and the version it read (`PUT /chats/:id`), then marks it done and gives the lock up. A
  message is its sender's to run until it has waited 30 s. Expired leases are settled inside each request that finds
  them, and what was taken goes back in the queue. The settings (model profile, API key, each cloud source's token and
  OAuth endpoints) are encrypted with a per-session key, wrapped with the same signed-wrap format scoped as
  `chat:<id>` for owners' and reviewers' verified computers only (`PUT /chats/:id/keys`, `PUT /chats/:id/config`).
  Making someone a viewer, taking them off the project, or removing them or one of their computers drops their wraps
  and marks the session; the next turn makes a new key. The holder runs with the settings in memory
  (`src/main/sharedChats.ts`, `runShared` in `src/main/api/chats.ts`). Changes are announced as a `chat` event on the
  live stream, which is only a hint: apps also look every 10 s.
- **The workspace's AI provider setup (CiteSeal Cloud only).** One model connection per workspace, the shape of a
  shared session's settings without `storage`: `{ v: 1, profile, apiKey }`, encrypted under
  `provider-config|<teamId>|<epoch>` with a provider key wrapped (signed, scope `providerKeyScope(teamId)`, wrap
  context `wrap|provider:<teamId>|<deviceId>`) for owners' and reviewers' verified computers. The routes
  (`GET /provider`, `PUT /provider/keys`, `PUT /provider/config`, `DELETE /provider`,
  `POST /provider/offers/:id/decline`) and their tables live in CiteSeal Cloud; this repository keeps only their
  formats (`providerKeyScope`, `providerOfferContext`) and wire types (`RemoteProvider`, `ProviderNotice`, ...) in
  `server/protocol/`, and the relay passes on a `provider` notice on `GET /events` to writers' computers. Migration
  005 drops the tables a short-lived 004 created here. The relay tells its host when someone loses access with
  `RelayDeps.onAccessLost(sql, teamId, lost)`, inside the same transaction, wherever it drops session keys: a lower
  role (`demotedTo`, owner to reviewer included), a removed member (`removed: true`, called before the delete) and a
  removed computer. `RelayDeps.routes(app, ctx)` registers a host's own routes after the relay's, behind the same
  signature check (CiteSeal Cloud serves `/provider` this way); `server/src/app.ts` exports `App`, `RouteContext`,
  `HttpError`, `log`, `one`, `DeviceRow`, `Principal` and `Role` for them. In the app (`src/main/workspaceProvider.ts`) a 404 from `GET /provider` means the server does not
  offer it and nothing is shown. Otherwise it is the model profile `WORKSPACE_PROFILE_ID` (`'workspace'`), resolved in
  `profileById` with its API key served from memory by the secret-store overlay in `api/context.ts`; new sessions
  start on it, and a session's own choice overrides it. An owner's app makes every new key; any writer's app wraps
  the current one for writers' computers that lack it. An offer from CiteSeal staff (encrypted under
  `provider-offer:<id>`, its key wrapped unsigned for owners' computers) is never run as it is: accepting decrypts it,
  makes a new provider key and stores it with `PUT /provider/keys` and `acceptOffer`, so the setup in use is always
  one an owner's computer encrypted and signed.
- **One stream per computer.** `GET /events` carries everything the server passes on to a computer. Change notices:
  `project.head` (new log entries, with how far the log has got), `chat.updated` and `team.changed`, with ids only.
  And, for the projects its member is in, what `GET /projects/:id/live` carries for one project: live messages and
  session notices (`events: 2` at `/info` says so; the app then opens no stream per project). Whatever names a project
  goes only to its members' computers, and a computer is not told what it did itself. The app fetches as always when
  a notice arrives. While notices are arriving it looks on its own only every two minutes (every minute for shared
  sessions); without them, every 20 and 10 seconds as before. A stream that ends is reopened after a wait that grows
  with each failure, up to a minute, and differs from computer to computer. A request waiting for a session lock
  listens for the lock's notice and then looks only every two seconds.
- **Refusals and versions.** A refusal the app must act on carries a `code` beside its words (`stale_key`). A server
  says the newest and the oldest protocol it speaks (`protocol`, `protocolMin`); the app joins if they have one in
  common. The app gives a server 30 seconds to answer (three minutes for a conversation or a batch of entries).
- **Addresses.** With the log encrypted, the server cannot stamp entries with the caller's address. It tells each
  computer the address it sees, and the desktop writes that into its own entries (`serverSeenIp`).

### The protocol, in one place

What a desktop and a server have to agree on is in `server/protocol/`, and both import it; neither keeps a copy.

- `formats.ts` – what computers sign and what the server chains (request, entry and key-wrap signing inputs,
  `chainHash`, device ids). `src/main/e2e.ts` re-exports these and adds what only a desktop does (encrypting,
  wrapping keys).
- `limits.ts` – sizes and timings (`MAX_ENTRY_CHARS`, `LOCK_LEASE_MS`, `MAX_LOCK_WAIT_MS`, …) and `PROTOCOL_VERSION`.
  The desktop refuses to join a server whose `GET /info` gives another version.
- `wire.ts` – each route's request as a zod schema, which the server parses with, and each answer as a type, which
  the routes are checked against (`satisfies`) and the desktop's `sync.request<…>` calls use.

`server/conformance/` is the definition of the protocol as tests: `protocolConformance(host)` takes a `Host` (a
workspace with its owner joined, a clock, a way to make computers) and runs every protocol test against it.
`server/tests/conformance.test.ts` runs it against this server; `server/tests/server.test.ts` holds only what is
this server's own (settings, first start, the recovery link).

### One relay, two hosts

`createRelay` (`server/src/app.ts`, routes in `server/src/routes/`) is the relay as one workspace sees it: every
query is scoped to the workspace the host passes in as `env.workspace`. A host supplies the database, how an invite
link is written, and the workspace's single sign-on if it has one (`RelayDeps`).

- **This server** is `createApp`: the relay for its one workspace at the root of its address, plus `/healthz`.
- **The hosted service** (CiteSealCloud) keeps many workspaces, each at `<address>/<slug>`, and adds what only a
  hosted service has (creating a workspace, access codes, single sign-on per workspace).

Both databases have the same tables for what the relay touches: every row names its workspace, and ids a computer
chooses or derives (device, project, conversation and queued-message ids) are unique within a workspace.
`003_workspace_keys.sql` brings a database from before that to this shape; `server/tests/migration.test.ts` fills
one in the old shape, upgrades it and reads everything back through the server. Only the hash of a session lock's
token is stored.

### Many teams on one server

Every row carries a team id and every request is scoped to the workspace the host resolved, so one deployment can
hold many separate teams. The server in this folder serves one; CiteSealCloud is the host that serves many. What a hosted service still needs is in [docs/hosting.md](docs/hosting.md).

### Tests

```bash
cd server && npm test     # the server, against in-memory Postgres
npm test                  # from the repo root: includes tests/team.test.ts, two desktops sharing through the real server code
```

## Known limits

- Without a workspace server, team members are local profiles with no sign-in.
- A local workspace is not uploaded when you connect to a server; it is set aside and restored when you disconnect.
- On a server, a member removed from a project keeps the key they already had; re-keying on removal is not built.
- Spreadsheets, archives and older Office formats are acquired and hashed but not readable by the assistant. See "Forensic tools" below for pictures, scans, video and sound.
- Batch transcripts (`src/main/models/batch.ts`, `src/main/forensics/pagejob.ts`) are offered where a preset sets `batch`: Claude, and OpenAI, Qwen and Moonshot through the OpenAI files-and-batches API. Left out on purpose: the zero-retention hosts (Groq, Together, DeepInfra, Cerebras), OpenRouter (batches are not ZDR and take image links only), Gemini (its OpenAI-compatible address cannot upload batch files), Mistral (own format), Azure (needs a separate batch deployment) and Fireworks (batches paused). Z.ai and DeepSeek have none. Checked against each provider's documentation on 2026-11-30.

## Trying it without a cloud account

For development, the app can serve a folder on this computer in place of Dropbox, OneDrive and Box, so the whole
setup flow can be tried before registering an app with a provider:

```bash
CITESEAL_DEMO_DRIVE=/path/to/some/documents npm run dev
```

"Connecting" a provider then opens that folder with no sign-in. The setting is ignored in a packaged build.

## Manual screenshots

```bash
npm run build && node scripts/screens/capture.mjs
```

`scripts/screens/capture.mjs` copies this computer's app data into `.screens/` (gitignored), opens it in the built
app and saves 2640 × 1720 pictures of the review screen, the model menu, a new session, the Findings, Review tables (and its document list), Chronology,
People, Highlights and Files tabs (list, search, timeline and graph), the finding form, a workbook on the document screen, the split review, a part's own screen, a document beside its transcript and the text recognition block (these four need a PDF split into parts, one with a transcript and a table, and a scan with unsure pages, and are skipped with a note where the workspace has none) and the AI models settings to `docs/screens/`. The copy never touches the network:
`scripts/screens/offline.cjs` makes every request fail, and the app loads it into the main process and the engine
through `CITESEAL_DEV_PRELOAD` (honored only when the app is not packaged; Playwright removes `NODE_OPTIONS`, so that
cannot carry it). Each process that loads it leaves a mark, and the script takes no picture unless both have. So the
copy shows the last workspace data fetched and cannot change anything on a workspace server, a cloud drive or a model
provider. A document in cloud storage cannot be opened in the copy unless a sealed copy of it is kept, so pictures of
the file review screen need one. Your name, email and workspace name are
replaced with "John Q. Public" and "My workspace" in the copy and on screen. `SCREENS_ONLY=review,findings` takes
only those; `SCREENS_OUT` saves elsewhere; `SCREENS_PROJECT='Some name'` opens the project whose name has those
words (a pattern; the default is the demo project). Look at every picture before committing it.

Renaming rewrites the copy's audit log, so in the pictures **Verify the audit log** reports the chain broken at the
first renamed entry (your own log is untouched), and a folder on this computer whose path is renamed cannot be read.
For data that is already anonymized, such as a demo-video run, set `SCREENS_KEEP_NAMES=1` to rename nothing, and
`SCREENS_SOURCE_DATA` to its data folder. The website's light pictures in `docs/screens/citeseal/` are taken that way
from a demo-video run, with `SCREENS_SCHEME=light`.

For checking the design rather than illustrating the manual: `SCREENS_FORMS=1` adds the forms, dialogs and menus,
`SCREENS_SCHEME=light` takes the light theme (dark is the default), `SCREENS_SIZE=640x480` takes another window
size, and `SCREENS_MEASURE=controls.json` writes the height, corner radius and type size of every button and field
on each screen, so controls of one kind can be checked to be drawn one way. Colors, corner sizes, control heights
and shadows are named once in `src/renderer/src/styles/base.css` (`styles.css` imports the area files in cascade order); use those names rather than new values.
`docs/design/ux-consistency-audit.md` lists each repeated control (menus, filter bars, type-to-choose lists, confirm
dialogs, status badges, banners), the one implementation to use for it, and the differences still open.

## Demo video

`docs/screens/citeseal-sffa-walkthrough.mp4` is a narrated walkthrough of a live review of public records from
*Students for Fair Admissions v. Harvard*. To record it again (macOS, with ffmpeg installed):

1. Put the three PDFs in one folder (default `/Users/Shared/CiteSeal Demo/SFFA v. Harvard`, or set `DEMO_DOCS`):
   the [2019 opinion, ECF 672](https://storage.courtlistener.com/recap/gov.uscourts.mad.165519/gov.uscourts.mad.165519.672.0.pdf),
   the [Card report, ECF 419-33](https://storage.courtlistener.com/recap/gov.uscourts.mad.165519/gov.uscourts.mad.165519.419.33.pdf)
   and the [Arcidiacono report, ECF 415-1](https://storage.courtlistener.com/recap/gov.uscourts.mad.165519/gov.uscourts.mad.165519.415.1.pdf).
2. In the app, set up the model profile to use (default name `DeepSeek`, or set `DEMO_MODEL`).
3. Record, then cut:

```bash
npm run build && DEMO_WORK=.demo-video/run1 node scripts/demo-video/record.mjs
```

```bash
python3 scripts/demo-video/edit.py .demo-video/run1/frames.json .demo-video/run1/marks.json .demo-video/run1/walkthrough.mp4
```

4. Add the narration and music, then put both files in place:

```bash
python3 scripts/demo-video/voiceover.py .demo-video/run1/walkthrough.mp4 .demo-video/run1/walkthrough-final.mp4
```

```bash
cp .demo-video/run1/walkthrough-final.mp4 docs/screens/citeseal-sffa-walkthrough.mp4 && cp .demo-video/run1/walkthrough.jpg docs/screens/citeseal-sffa-walkthrough.jpg
```

`voiceover.py` needs `ATLAS_CLOUD_KEY` in the repository's `.env` (gitignored). The narrator is ElevenLabs
v4 Turbo (voice `Jessica`) and the music MiniMax music-3.0, both through Atlas Cloud; each line
starts at a set time in the cut and the script stops if one would run into the next, so a changed cut or wording is
caught. What it generates is kept in a `voiceover` folder beside the output and reused. Qwen's speech models were
tried first and do not work on a Token Plan key: every voice fails with "Engine error [411]".

`edit.py` also writes the title card as a `.jpg` beside the video, used as its poster. The manual shows the video as
that picture linking to the file, which GitHub can display; the website turns it into a player and publishes both
files under `/manual/media/` (`site/src/lib/remark-manual.mjs`, `manualMediaFiles` in `site/astro.config.mjs`).

`record.mjs` drives the built app with Playwright in a fresh data folder under `DEMO_WORK` (gitignored), which
holds only that one model profile and its stored key, copied from this computer's app: never a server sign-in,
project keys or cloud tokens, and it refuses to record if the app is signed in to a workspace server. The workspace
is "My workspace" and the reviewer "John Q. Public". The computer is shown as `demo-laptop` at `192.168.1.20`:
`redact.cjs` replaces the name and addresses in both the main process and the engine (which writes the audit log),
loaded through `CITESEAL_DEV_PRELOAD`, and the recording stops before it starts unless both processes confirm they
loaded it. The script answers the assistant's questions with their first choice and captures frames through the
DevTools screencast, since Playwright's own video recording stops this Electron version from opening its window.

The walkthrough is a list of scenes: project, folder, cross-checks, the question and the helpers' work, findings,
a citation in the viewer with its linked files, confirming every finding, a follow-up for the chronology and who's
who, the chronology, who's who, highlights, the files graph, the audit log (verify, filter by file, open an entry)
and the export. A scene that fails (a label changed, or the model answered differently) is written to
`failures.json` with a screenshot, and the recording goes on. The run makes two rounds of real model calls and takes
10–20 minutes. `DEMO_CHECK=1` starts the app, checks that the page fills the recorded 1440 × 900 frame, saves one
frame and stops, with no model call: the page is laid out through Chrome's own device emulation, because a window
smaller than the layout cuts off the right edge.

`edit.py` adds a title card and speeds up the waits for the model. It leaves the picture without subtitles, since the
narration says what each scene shows; `--captions` burns each mark's text in, which helps when timing new lines. To leave a scene out of a cut (the
model made no highlights, say), set its mark's `kind` to `skip` in `marks.json` and cut again. The narration in
`voiceover.py` starts each line at a time in the cut; after a new take, work out when each mark starts in the cut and move the lines.

## Forensic tools

Besides browsing and reading, the AI assistant can:

| Tool | What it does |
|---|---|
| `inspect_metadata` | Reads what a file records about itself: authors, software, embedded dates, PDF save history and signatures, tracked changes in Word files, camera, capture time, editor and GPS in photographs, recording time, codecs and encoder in MP4/MOV video. Flags content that does not match the file extension. |
| `compare_documents` | Lists the passages that appear in only one of two documents, with page numbers. |
| `extract_facts` | Pulls out dates, amounts, email addresses, phone numbers and web addresses with their pages. |
| `list_evidence` | Lists acquired files with their hashes and groups byte-identical copies. |
| `view_image` | Shows the model a photograph, a screenshot, a scanned PDF page, or one moment of a video. |
| `video_overview` | Shows the model one sheet of frames spread across a video, or across part of it, each labeled with its time. |

Photographs and scans of documents are read by OCR on this computer (English only; the recognizer and its data ship
with the app). Text read that way is marked, and a finding that quotes it carries a "read by OCR" label.

**Reading a scan.** `OCR_ENGINE` in `src/main/forensics/ocr.ts` names the recognizer and its settings, and is kept with every text read by it. A reading that came from other settings is not taken as read, so a document read before a change of settings is read again the next time it is opened, and gets a second `.ocr.txt` version; the earlier one stays on record and reads as the words it held (`textversion.ts`). One reading of a page gives its text, its confidence and each word's place; the words are kept per page beside the copy (`scan-words-<page>-r<version>.json`), and so are the tables found on a page (`scan-tables-<page>-r<version>.json`, written when the document is read; `ExtractedText.tables` counts them per page and the screens' `pageTables`, `pageTableCsv` and `exportPageTable` calls read them). Tables are found only in the body lines of a page the recognizer read, never on a court transcript page, and a quote is also tried with the pipes and the dash row of written tables turned to spaces (`withoutTablePipes`). A PDF page with a picture is read by the recognizer when it has under 200 characters of its own (`SCAN_TEXT_CHARS`), when it is a scan whose picture covers the page and whose text is a hidden layer, or when its own text shows the marks of a poor reading (`textlayer.ts`). In the last two cases the reading replaces the page's text if its confidence is `LOW_OCR_CONFIDENCE` (60) or more; the file's own text is kept aside, with the reason, and written under the page in the plain-text version. Headers, footers and stamps on a read page are written after the body as `[header]`, `[footer]` and `[stamp: "…"]` (`layout.ts`); a running header or footer needs three pages. `EvidenceStore.readAgain` (the document screen's **Read again with text recognition**) discards the kept text, words and tables and reads through the same path as any reading.

**How a page's lines are laid out.** `src/shared/pageRegions.ts` finds, from the word boxes alone, where a page sets two sides across from each other (one gutter, two sides; a table of three columns, a list and anything else it does not recognize is left alone). A region is `columns` when each side has a run of three or more lines one under the next, and then, if both sides are running text (four words a line on average), the selection overlay lays the left column down whole and then the right (`readingOrder` in `src/shared/scanOrder.ts`); it is `pairs` when one side's lines each stand alone, the other side runs at most three lines and the lines are short, and then `readPage` writes the page's text row by row, the two pieces three spaces apart (`withPairedRows` in `readpage.ts`, which keeps the recognizer's paragraph breaks by matching its lines to the words'). A page with no table and no transcript line numbers is the only kind rewritten. `quoteAppears` also accepts a quote that runs from a header into the body, or from the body into a footer or stamp, in the order the overlay lays the words down (`acrossTaggedLines`). Changing how page text is put together changes the text a reading comes to, so it changes the engine's name: `OCR_ENGINE` ends with `page layout 3` (2 was captions by row and no table from a figure; 3 is message threads), and a document read before keeps its text until it is read again from the document panel. A picture laid out as a message thread is written with a line above each message saying its side (`messageThread` in `src/main/forensics/messageThread.ts`, called first in `bodyOf`): no wider than tall, a median letter at least 1.5% of the picture's width, no line over 46 characters, four or more messages with at least one starting on the common left line and one set in from it and ending past 78% of the width. The rules were tuned on the recognizer's real output for drawn screenshots, kept as word boxes in `tests/fixtures/threads/` (three threads, a dark-mode thread whose right side the recognizer does not read, a letter and a form); there is no image decoding in the packaged app, so bubbles and colors are not looked at. A table whose words have a median confidence under 60 (`MIN_TABLE_CONFIDENCE` in `tables.ts`) is not written as a table: a figure or screenshot read as noise otherwise passes for one.

A part follows its file's reading: while the file's reading is at hand, a part's text, words and tables are those of the file's pages (`EvidenceStore.text`, `keptWords`, `keptTables`); what `keepPartReading` keeps beside the part is the fallback for a file that is not on this computer, and is made again each time the file is read.

**Searchable PDFs.** A scanned PDF leaves the app searchable. `EvidenceStore.searchableCopy` gives a scanned PDF — an original or a part — with the words kept for each read page laid over it as a hidden text layer (`searchablePdf.ts`): text in rendering mode 3, one word to its box, as tall as it and stretched to its width (`Tz`), and turned with the page, so a PDF reader searches, selects and copies the recognizer's text where the picture shows it. Nothing is read a second time; each word is laid through where the page's picture sits on the page (`PictureFacts.placement`, the matrix the picture is drawn with; `pdfPicturePlacements`), since a scan's picture is often larger than the page's crop box, or turned, and a word's box is a place in the picture, not on the page as shown. The screen is given the same words through the same placement (`scanplace.ts`, applied in `scanWords`): what is kept beside a document stays a place in the picture, and the viewer lays words over the page as shown, so without it a selection on a cropped scan sat several points off its words. The original's own creator and dates are kept and only the producer is set, to a fixed value; the bytes depend only on the original and the kept words, so the same words make the same bytes on any computer. Characters the standard font cannot hold are left out of the layer. It is made when asked and kept nowhere, so a scan is not stored twice: `exportDocumentReview` puts the comments on it in place of the bare scan (falling back to the scan when its words are not kept here; the audit entry's `searchable` names the recognizer and the layered file's hash), and `saveSearchablePdf` (**Actions › Save searchable PDF…**) writes it where the person chooses, logged as `evidence.save_copy` with both fingerprints. The record, its fingerprint and every finding stay the original's. Word places must be the four-decimal fractions the recognizer gives (`scanLines` in `ocr.ts`): the positions file keeps four places, so finer values would make different bytes after a reload. `EvidenceStore.makeSearchablePdf` and the derived kind `ocr-pdf` (a kept, recorded copy, made again exactly by `ensure`) remain for records made while that was an action on the document screen; nothing in the app makes new ones.

Re-reading each table cell from a crop of the picture (single-line segmentation, 2 to 4 times larger, kept only where its confidence beat the first reading's) was measured on the tables of DNA page 4 and volume page 169 (237 cells) and not adopted. The first reading had 91.1 percent of cells exact and a character error rate of 1.39 percent; the best setting reached 94.1 and 0.95, fixing eight cells (`D138317`, `.4105`) and breaking one that was right (a lone capital "I" read as "i"), and on three more tables held out it fixed four and broke a header the same way. Cropping the whole table at 2 to 3 times and mapping its words back to the cells was no better. Nothing is corrected by rule or dictionary, so a cell is what the recognizer read from the picture.

`tests/fixtures/tables/` holds two invented pictures (a ruled table and one with no lines) read by the real recognizer in `tests/forensics.test.ts`; its README gives how they were made and their SHA-256.

`scripts/ocr-eval.mjs` is a developer measurement, not part of the app. It reads the pictures of chosen pages of a scanned PDF under many recognizer settings (model, page segmentation mode, dpi, upscaling) and scores each run:

```bash
node scripts/ocr-eval.mjs <pdf> --pages 1,3,169 --out <folder> [--reference <folder of page-N.txt>] [--quick]
```

It writes each run's text and words and a `summary.csv` under `<folder>`, and prints the same as a table; the header of the script lists every option. On eight sample pages, automatic page segmentation (3) at 300 dpi with the smaller `best_int` English model raised the mean confidence from 82.6 to 89.3; upscaling the picture did not help. Those are the settings in `ocr.ts`.

**Video.** Frames are decoded on this computer by the video decoder built into the app, in a hidden page with no
network access, so no extra software is needed. MP4, MOV and WebM files using H.264, VP8, VP9 or AV1 work; HEVC
depends on the computer, and AVI does not. Opening a video samples a frame about once a second (40 at most), reads
the writing in each by OCR, and makes it searchable and citable by frame number and time. That suits screen
recordings and filmed documents. Frames between samples are not seen.

**Speech.** `transcribe_speech`, and **Transcribe speech…** in the app, write out what is said in a sound recording
or a video's soundtrack as a text document with a time on every line (`derivedFrom.method = 'speech-transcript'`,
`<name>.speech.txt`). It runs on this computer:

- `src/main/speech.ts` opens the file in a hidden, sandboxed page with no network access (the pattern of
  `frames.ts`). The page decodes the sound to 16 kHz mono with the app's own decoder and runs Whisper base through
  the browser build of `@huggingface/transformers` on `onnxruntime-web` (WebAssembly, all cores; the page is
  cross-origin isolated for threads). The library's files are served to the page from `node_modules` by a custom
  protocol, joined by an import map, so nothing is bundled and no native module is loaded. `onnxruntime-node` and
  `sharp`, which the package also depends on, are never loaded and are left out of the installers
  (`electron-builder.yml`).
- `src/main/forensics/speech.ts` cuts the recording into pieces of at most 28 seconds, at the quietest moment of
  each piece's last third, and sets aside pauses of two seconds or more: Whisper invents words when given silence.
  Each piece is one call, so progress and **Stop** work between pieces.
- `src/main/speechModel.ts` pins the model: repository, revision and the SHA-256 of each file. It is not shipped.
  The first transcript downloads about 132 MB from `huggingface.co` into `<userData>/speech-models`, a file is put
  in place only once its hash matches, the download is a `speech.model_download` audit entry, and every file is
  hashed again before the model's first use in each run of the app. To change the model, change that table.
- Not done: telling speakers apart, word-level times, translation, GPU acceleration (WebGPU is available to the
  page but untried), and streaming decode for recordings too long to hold in memory.

**Search by meaning.** Off by default; turned on per computer in Settings › This computer. Each readable
document's pages, and the app's own transcripts, are cut into passages of 180 words (step 150) and turned into
384-number vectors by BGE small English v1.5, kept as int8 BLOBs in `meaning_passage` beside `meaning_doc` (one row
per document, with the version of its text and the model it was made with).

- `src/main/meaningEmbed.ts` runs the model in the shell process's hidden, sandboxed page, the pattern of speech:
  `@huggingface/transformers` web build, files served by the `evidence-meaning:` protocol, no network. It uses the
  16-bit file on WebGPU when the page gets an adapter and on WebAssembly otherwise; the vectors agree to four
  places. Measured on an Apple-silicon laptop: 64 passages in 0.46 s on WebGPU against 3.0 s on WebAssembly (the
  8-bit file is no faster on either), so the Avery copy (242 documents, 9,587 passages) took 2 min 45 s.
- `src/main/meaning.ts` holds the index: what each project has to make vectors for (the search index's documents,
  transcripts read through `evidence.text`, email attachments from kept text only), the background queue (kicked
  by `fullText.onPut`, by `evidence.onAcquire` for transcripts, 20 s after start and every 15 min; it waits while
  `runs.size > 0`), and a brute-force cosine search over the project's vectors held in memory; a search of the Avery copy takes
  about 140 ms, the question's vector included. Hits under 0.5 are dropped.
- `src/main/meaningModel.ts` pins the model like `speechModel.ts` (about 67 MB into `<userData>/speech-models`).
  Changing the model or its file format re-makes every vector, since both are part of what `meaning_doc` records.
- `searchProject` and the assistant's `search_project` add the pages near in meaning that the words did not find.

**Handwriting.** OCR does not read handwriting reliably. Pages where OCR was unsure are flagged, and the assistant is
told to look at the picture and transcribe it itself, marking words it cannot make out. We tried a local handwriting
model (TrOCR, through `@huggingface/transformers`) and did not include it: it reads one line at a time, and on test
lines it changed a year and added words that were not there, with no measure of confidence. That is the wrong way to
fail in this application.

Not covered yet: a reading of handwriting that can be cited, languages other than English for OCR,
the secondary pictures in a HEIC file (bursts, depth maps), and pixel-level tamper analysis of images.

HEIC photographs are decoded with `heic-decode` and `libheif-js` (libheif compiled to WebAssembly, LGPL-3.0, with
its HEVC decoder) into a PNG copy recorded as a derived document (`src/main/forensics/heic.ts`). The PNG is written by
the app itself, not a library, so the same pixels always give the same bytes and a lost copy can be made again and
checked against its fingerprint.

## License

CiteSeal is free software under the [GNU Affero General Public License, version 3](LICENSE). You may use, study, change and share it. If you run a changed version as a service for other people, you must make your changes available to them under the same license.

## Website (`site/`)

The public site for citeseal.org is an Astro project. It publishes the user manual straight from `docs/manual/`
and takes its screenshots from `docs/screens/`, so a manual change shows up on the site at the next build.

```bash
cd site
npm install
npm run dev        # http://localhost:4321
npm run build      # static output in site/dist
npm run deploy     # build, then publish to Cloudflare
```

- The site is served by Cloudflare Workers as static files, with no Worker code; `site/wrangler.jsonc` names
  the Worker (`citeseal-site`) and the folder it serves. `npm run deploy` needs `wrangler login` once, on the
  Cloudflare account that holds citeseal.org. The Worker answers at citeseal.org and at its `workers.dev`
  address.
- `.github/workflows/deploy-site.yml` builds and publishes the site on every push to `main` that changes
  `site/`, `docs/manual/` or `docs/screens/`, and can be run by hand from Actions > Deploy website. It needs the
  repository secret `CLOUDFLARE_API_TOKEN` (a Cloudflare API token made from the "Edit Cloudflare Workers"
  template, limited to the account that holds citeseal.org) and the repository variable `CLOUDFLARE_ACCOUNT_ID`.
- The address early-access requests go to is `CONTACT_EMAIL` in `site/src/site.ts`.
- Links between manual chapters are rewritten by `site/src/lib/remark-manual.mjs`; a new chapter file named
  `NN-title.md` appears on the site as `/manual/title/` without further work.
- Marketing pages must not claim more than this README and the manual do. `PRODUCT.md` records that rule.

## Packaging

```bash
npm run dist       # builds the app, then installers for this platform, into dist/
```

`electron-builder.yml` holds the packaging settings: DMG and ZIP on macOS (arm64 and x64), an NSIS installer on
Windows, AppImage and .deb on Linux. The OCR packages are unpacked from the archive because their worker thread
loads code and language data from disk.

`.github/workflows/build.yml` runs typecheck, lint and tests on every push to `main` and every pull request. It
packages on all three platforms only when run by hand (Actions > Build desktop app > Run workflow), and then
uploads the installers as workflow artifacts; releases always package. The jobs live in `package.yml`, which
both workflows call.

**Cutting a release.** On GitHub, open Actions > Release > Run workflow and enter a version such as `0.2.0`.
`.github/workflows/release.yml` then writes that version to `package.json` and pushes the commit to `main`,
builds the installers from that exact commit on all three platforms, and creates a GitHub release `v0.2.0` with
the installers and a `SHA256SUMS.txt`. It is a draft by default; publish it on GitHub when you have looked at
it (the tag is created when the draft is published). If packaging fails, run it again with the same version.
The website links to the releases page (`RELEASES_URL` in `site/src/site.ts`).

The macOS builds are signed with the Developer ID certificate and notarized by Apple, from these repository
secrets: `CSC_LINK` (the `.p12`, base64), `CSC_KEY_PASSWORD`, and the App Store Connect API key as
`APPLE_API_KEY_P8` (the `.p8` file's text), `APPLE_API_KEY_ID` and `APPLE_API_ISSUER`. The packaging workflow
fails if the app is not accepted by Gatekeeper as notarized. Without the secrets (a pull request from a fork) the
build is unsigned. The Windows installer is not signed yet.
