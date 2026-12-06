# Roadmap

What CiteSeal could add next, from a review of the app against about twenty competing products on 2 December 2026,
and against LiquidText, a reading and annotation app, on 5 December 2026.

This is an internal planning note, not a promise. The website must not claim anything here until it ships and is in
the manual (see `PRODUCT.md`). Facts about competitors come from vendor pages, release notes and trade press as of
that date; few were checked independently, and vendors change quickly.

## Where CiteSeal already leads

- **Quotations checked word for word.** A finding or saved document is refused unless every quote is on the cited
  page. The closest anyone else comes is Relativity aiR for Case Strategy ("if we do not find a match in the document,
  we're not going to generate a fact") and CoCounsel's verbatim extraction columns. No competitor reviewed documents
  a word-for-word check of quotations.
- **Chain of custody.** SHA-256 on acquisition, the provider's own hash checked, re-checks on every read, and a
  hash-chained audit log. None of the legal AI products reviewed mention hashing at all.
- **The team chooses where documents go.** Any model endpoint, including local ones; every call marked private or
  public; providers' policy pages snapshotted into the export. Only Nuix, Intella and Reveal let customers bring
  their own model.
- **An end-to-end encrypted team server** the customer can host, with no key that can read projects.
- **No way to write to the user's files.**
- **A free desktop app under AGPL**, against enterprise cloud products sold by quote.

## Tabled

On December 3, 2026 the three items under **Now**, and cite-checking, the second check on a claim, people and who
wrote to whom, findings as Excel, and the gaps left in review tables and the chronology were built. Everything else
below is tabled until it is taken up again:

- reading chat exports other than WhatsApp's (Slack, Teams) (ZIP archives, and Outlook data files, PST and OST, were
  built on December 5, 2026; PowerPoint, .pptx and .ppt, and WhatsApp chat exports on December 6);
- languages other than English; first-pass coding with measured accuracy; reusable instructions;
- the assistant saving a document as Word, and captured frames in the exports;
- a quality-check step and batches in review (rows can be given to teammates);
- everything under **Later**, **To decide** and **Not planned**.

## Now

The three that matter most: two build on the quotation check, and the third is what legal and forensic-accounting
reviewers need before they can start.

### 1. Review table

**Built on December 3, 2026** (manual, [chapter 7](manual/07-review-tables.md)): documents as
rows and questions as columns, each question answered in words, yes or no, a date or a number; each cell answered from
its own document with a quotation checked word for word (`answer_review_cell`, `read_review_table`,
`add_review_rows`), or by a person; confirm and reject cell by cell or all at once; chosen rows filled first as a trial;
a reworded question marks its answers as answers to the earlier wording; confirmed cells are never overwritten; shared
with the team like findings; Excel (answers, quotations, questions) and CSV export, and a line per table on the report's
cover. Rows are files in the project's folders, chosen by folder, and opened only when answered. The assistant can set a table up when asked (`create_review_table`), from named files or whole folders. Rows given to
teammates, and answers found from the search box, the same day.

A grid with documents as rows and questions as columns. Each cell is an answer with a quotation checked like a
finding's, and a person marks each cell verified. Questions can be tried on a few documents before a full run; new
documents added to the project fill in without disturbing verified cells. Exports to Excel.

- **Who has it:** Harvey (Review Tables), Legora (Tabular Review), Hebbia (Matrix), CoCounsel (Tabular Analysis, with
  verbatim columns that open the source at the passage).
- **Why:** it is now the standard way legal AI is used across many documents. CiteSeal's helpers can already split a
  large job up, but the result is prose in a session, not a table a person can check cell by cell.
- **Fits with:** findings (each cell is a small finding), helpers (one per batch of rows), the audit log.

### 2. Fact chronology

**Built on December 2, 2026** (manual, [chapter 6](manual/06-chronology.md)): facts with a date as
precise as the documents give it, people, issues and quotations checked word for word; proposed by the assistant
(`add_to_chronology`, `list_chronology`) or written by a person, from the Chronology tab or from words selected in a
document; confirm, reject and edit; marked stretches with nothing on record; shared with the team like findings; PDF
and CSV export, and a section in the review report. Facts that may contradict each other flagged by the app,
documents referred to but not in the project, and a Word export, the same day.

Facts as records of their own: a date, the people involved, the issues, a checked citation, and a status of "needs
review" or "verified", which only a person can set. The app flags facts that contradict each other, date ranges with
nothing in them, and documents that are referred to but not in the project. Exports to Word and Excel.

- **Who has it:** Relativity aiR for Case Strategy (timeline with issue lanes, Word export with live links), Harvey
  Facts & Chronologies and Fact Graph, Mary Technology, CaseFleet, Everlaw Storybuilder, Legora (through Wexler).
- **Why:** a chronology is the first thing most legal and investigative reviews produce. Today the Files tab's
  Timeline orders documents by their date, and a timeline of events exists only as a Markdown file the assistant
  saves.

### 3. Email archives and spreadsheets

**Excel workbooks built on December 3, 2026** (manual, [chapter 14](manual/14-file-types.md#spreadsheets)): .xlsx
and .xlsm read sheet by sheet as rows of cells, numbers as stored, dates written out, formulas listed, hidden sheets,
rows and columns named; a long sheet in parts of whole rows; a quotation checked like any other, then its cells
recorded with it (`'Bank 2023'!B3:D3`) and shown wherever the quotation is; the document screen draws a sheet as a
grid the width of the screen, a citation's cells outlined on it. Older Excel .xls (from the compound file, with notes), OpenDocument .ods and comments on cells followed the same
day, and Word documents, .doc and .docx, with footnotes, headers, comments, and tracked changes and hidden text
marked. **All of an .xls built on December 6, 2026**
([chapter 14](manual/14-file-types.md#what-else-an-xls-gives)): the text of its formulas as Excel writes them (every
token of [MS-XLS], 477 built-in functions and the Excel 4.0 macro commands; shared and array formulas and data tables
at each cell; a formula not read with certainty said so, never guessed), its hyperlinks, data validation, text boxes,
headers and footers, charts' series, defined names, links to other workbooks, VBA modules named and Excel 4.0 macro
sheets read; Excel 5.0/95 workbooks in their code page; workbooks Excel encrypted only against changes; a file cut
short read as far as it goes; time past a day ("[h]:mm") as Excel shows it in every workbook; workbooks read the old
way read again. Still open: the same lists for .xlsx, and everything else in this item.

Read the file types that are acquired but not read today
([chapter 15](manual/15-limits-and-troubleshooting.md#what-the-app-does-not-do)):

- email containers: PST, MBOX and MSG (MBOX and MSG read since December 3, 2026, PST and OST since December 5);
- spreadsheets: XLSX (forensic accountants cannot work without them);
- older Office formats: .doc, .xls, .ppt (.doc and .xls read since December 3, 2026; .ppt, with .pptx, since
  December 6);
- ZIP archives (read since December 5, 2026);
- chat exports (Slack, Teams, WhatsApp) (WhatsApp read since December 6, 2026).

With email come threading, attachment families (an email and its attachments as one unit) and de-duplication.

**Email built on December 3, 2026** (manual, [chapter 14](manual/14-file-types.md#email)): .eml, Outlook .msg and
.mbox read as headers and body; attachments unpacked on opening as documents of their own linked to the email, by a
person or the assistant (`open_attachment`); the messages a reply quotes or forwards shown as messages of their own,
rebuilt from the text and labeled so, each quotation still checked against the text; the messages of a thread printed
to PDF from Outlook or Gmail found in its text (counted in who wrote to whom; the PDF opens as its pages). **Who wrote to whom built the same day** (manual,
[chapter 8](manual/08-people.md#who-wrote-to-whom)): every message counted once with each place it was found, by people
(matched to the who's who) and by conversation, with dates read in the main European languages. **Outlook data files
built on December 5, 2026** (manual, [chapter 14](manual/14-file-types.md#outlook-data-files-pst-and-ost)): .pst and
.ost up to 50 GB, streamed into the store and read from the copy on disk, never whole in memory, as one mailbox, a
message for each item (mail, appointments, contacts, tasks, notes) in a fixed order with its folder; attachments
listed as read and unpacked one at a time, re-extracted and hash-checked like any other; counted in who wrote to whom
and found by search; a long mailbox shown 200 messages at a time. Read up to 50,000 messages, 20,000 characters of a
body and 50 million characters a file, each cap said in the text. Still open: reading a mailbox past those caps (its
text kept and shown a message at a time rather than as one list), resuming a stopped reading, and files with Outlook's
"high" encryption.

**ZIP archives built on December 5, 2026** (manual, [chapter 14](manual/14-file-types.md#zip-archives)): a .zip reads
as the list of its files (path, size, date, and why any file is not unpacked); each file is unpacked byte for byte when
the archive is read, as a document of its own linked to the archive (`derivedFrom.method = 'archive-entry'`), with its
own fingerprint and audit entry, searched, listed under the archive on the Files tab, labeled, a row of a review table,
and opened by the assistant (`open_archive_entry`); taken from the archive again when its copy is missing, never saved a
second time beside the originals. Limits: 200 MB a file, 5,000 files and 2 GB an archive, three archives deep; files
protected by a password, the clutter a Mac adds and damaged files listed with the reason. Still open: other archive
kinds (.rar, .7z, .tar), password-protected ZIPs and chat exports other than WhatsApp's. **PowerPoint built on December 6, 2026** (manual,
[chapter 14](manual/14-file-types.md#powerpoint-presentations)): `.pptx` and `.ppt` read a slide to a unit in the
order of the slide show, with speaker notes, and a `.pptx`'s tables, picture descriptions, hidden slides and comments;
a `.pptx` with a password to open asks for it. Still open: a `.ppt`'s comments, and encrypted `.ppt` files.

**WhatsApp chat exports built on December 6, 2026** (manual,
[chapter 14](manual/14-file-types.md#whatsapp-chat-exports)): a .txt file, on its own or unpacked from a ZIP, known as
an export by its lines (iPhone and Android forms; dates with slashes, dots or dashes, two- or four-digit years, 12- and
24-hour clocks), never by its name; its text kept as the file's, cut into sections between messages; the document
screen showing each message with its sender, time and day, system lines apart, and the files it names opened from the
same archive or folder; counted in who wrote to whom (each message to everyone else who wrote in the chat, one
conversation a chat, phone numbers matched however spaced, a chat exported twice counted once); the assistant told who
wrote, when and how the dates were read. The order of the dates (day or month first) is decided for the whole file
from its own evidence, and not guessed when it gives none. Still open: Slack and Teams exports, AM and PM written in
other languages, and the media a chat sent read as part of it.

- **Who has it:** every eDiscovery platform (Relativity, Everlaw, DISCO, Reveal, Logikcull), Nuix, Intella.
- **Notes:** each item unpacked from a container needs its own evidence record pointing at the container, the way OCR
  text points at its original (`derivedFrom`). A quotation from a spreadsheet needs a citation form (sheet and cell
  range) that the checker can test.

## Next

### Cite-check a draft

**Built on December 3, 2026 and taken out on December 4**: every quotation in a draft in the project was found in
the documents read (ellipses and bracketed changes allowed), its citation read (page, pages, transcript lines, the
document by name, title or exhibit number, "Id."), and given a verdict: verified, wrong page, in another document, not
word for word, or not found, with a report saved as PDF. The document screen no longer offers it and the manual no
longer describes it; the audit log still reads the entries it made. Open again.

The user brings a memo or brief and the app checks every quotation and pin cite in it against the evidence, with the
same rule as findings. Clearbrief (a Word add-in with a Cite Check Report) and Everlaw for Word do a version of this.
CiteSeal already has the checker.

### A second check on the claim

**Built on December 3, 2026** (manual, [chapter 5](manual/05-findings.md#a-second-check-on-a-finding)): a chosen
model reads a finding and each quotation in its context and answers whether they support it (supports, in part, does
not, contradicts), why, and the strongest reading against it; kept on the finding as the model's reading, shared with
the team, logged as a model call.

The quotation check proves the words are in the document, not that they support the finding. A second model call
would judge whether the quotation supports the summary and argue the other side, with the result shown as the
model's proposal, never as a verification. Relativity aiR shows a "Consideration" against each call; Everlaw Deep Dive
says when the documents do not hold an answer.

### Languages other than English

OCR reads English only and nothing is translated. Relativity, Reveal, Cellebrite and Belkasoft (offline) cover 100 or
more languages. Translation could be a derived copy, like a transcript: quotable, labeled as a model's translation, and
pointing back to the original's words.

### First-pass coding with measured accuracy

The assistant tags each document (relevant, an issue, possibly privileged) with a reason and a checked quotation. A
person reviews a random sample, and the app reports precision, recall and elusion. Relativity aiR for Review, DISCO
Auto Review and Reveal aji do this; only Relativity reports the figures. This is how "the AI proposes, people decide"
gets measured.

### People and organizations

**Built on December 2, 2026** (manual, [chapter 8](manual/08-people.md)): a who's who per
project, with roles, other names that merge spellings, checked quotes and review status; each entry lists the facts of
the chronology that name it, and the chronology follows the merged names. Who wrote to whom followed on December 3
(see Email, above). **Matching by hand built on December 5, 2026**
([chapter 8](manual/08-people.md#who-wrote-to-whom)): the people and addresses in the emails that no entry has are
listed, and a person says who each is (Same as…, Match) or adds them. Still open: pulling people out of documents
without the assistant.

Extract the people and organizations in the documents, merge aliases and email addresses into one list of who is who,
and draw who communicated with whom. Today the graph joins files only. Relativity, Everlaw, Reveal, Harvey, Nuix,
CaseFleet and i2 all have some form of this.

### Search by meaning

**Built on December 5, 2026** (manual, [chapter 3](manual/03-files.md#search-by-meaning)): turned on for each computer
under Settings › This computer, and off until then; each readable document's pages, and the app's own transcripts,
are cut into passages and turned into vectors by a small English model that runs on this computer (BGE small v1.5,
fetched once, about 67 MB, each file checked against its fingerprint); a search then adds the pages near in meaning
that the words did not find, in the search box and in the assistant's project search, which says how much of the
project is covered so far. Still open: grouping similar documents, and languages other than English.

Search today matches words (with phrases and wildcards). Competitors also search by concept and group similar
documents: Reveal (Brainspace), Everlaw, Nuix, Exterro, Intella, Magnet. An index of embeddings kept on this computer
would fit the way the search text is kept now.

### Reusable instructions

Saved prompts, project templates and review protocols a team can share. Harvey (workflows and playbooks), Legora
(template library), Lexis Protégé ("Skills") and Everlaw (Workflows) all have them. CiteSeal has only the per-field
setting chosen at the start.

### Word and Excel output

**Spreadsheets built on December 3, 2026** (manual, [chapter 2](manual/02-projects-and-sessions.md#spreadsheets)): the
assistant saves an Excel workbook when asked (`save_spreadsheet`), with numbers, dates and formulas as Excel keeps them,
quotations in cells checked like a saved document's, and a Sources sheet listing each one. **Findings as Excel
built the same day** ([chapter 12](manual/12-audit-evidence-and-export.md#excel-workbook-of-findings)): a sheet of
findings and a sheet of every quotation with its document, place and fingerprint. **Word built on December 5, 2026**:
every export that was only a PDF can be saved as a Word document too, written from the same pages the PDF is printed
from (`htmlDocx.ts`): the review report ([chapter 12](manual/12-audit-evidence-and-export.md#word-report)), a session
([chapter 2](manual/02-projects-and-sessions.md#exporting-a-session)) and a document's comments
([chapter 3](manual/03-files.md#exporting-a-documents-comments)); the chronology had one already. Still open: the
assistant saving a document as Word, and frames in the exports.

The assistant saves only Markdown; findings export only as PDF or JSON; captured video frames are in neither export.
Add Word for saved documents and reports, Excel or CSV for findings, and frames with their notes in both exports.
Belkasoft exports to PDF, HTML, Word, Excel, CSV and KML; Relativity exports chronologies to Word.

### Assigning and batching review

**Partly built on December 3, 2026**: a review table's rows can be given to members of the project
([chapter 7](manual/07-review-tables.md#giving-rows-to-teammates)). Still open, and tabled: batches beyond a table, and
the quality-check step.

Hand batches of documents to reviewers, with a quality-check step before work is accepted. Everlaw Workflows has
routing, assignment and QC sampling; Harvey assigns rows of a review table to people.

### Active reading, from LiquidText

LiquidText is a reading and annotation app (iPad, Mac, Windows) that lawyers use to pull passages out of documents,
lay them out beside one another and link them. It has no AI and no evidence record; its strength is reading many
documents at once.

**Built on December 5 and 6, 2026** (manual, [chapter 4](manual/04-highlights.md) and
[chapter 3](manual/03-files.md#any-two-documents-side-by-side)):

- **The board** for LiquidText's workspace: highlights from any document as cards, notes, groups, several boards a
  project, zoom and pan with Fit, cards sized by hand, each card opening its passage. A card holds only its
  highlight's id, so what it quotes was checked when the highlight was made.
- **Passage links** for its Ink Links: two highlights joined with a reason, listed under both, drawn as lines on the
  board, shown side by side at a press.
- **Tags on highlights**, filtered on the Highlights tab.
- **Side by side** for its Pinch and parallel documents: any two documents, or one document twice, each pane at its
  own place, and a document in sections saying where each pane is.
- **PowerPoint**, which it imports: `.pptx` and `.ppt`, a slide to a unit, with speaker notes.

**Still open**, roughly in the order they matter:

- **The board beside the document.** LiquidText's workspace sits next to the page being read; ours is a tab of its
  own, covered when a passage is opened. This is what defines the product.
- **A board exported** to PDF or Word, as LiquidText exports its workspace; today a board cannot leave the app.
- **Area highlights as pictures on cards**: the part of the page itself, as LiquidText's freeform excerpts show it,
  not "An area of page 3".
- **Collapsing a document to its search hits or highlights**, each with a little of what is around it, as its
  Collapse and HighlightView do; our Highlights tab lists quotes without their surroundings.
- **Acting on every search hit at once**: highlight, tag or link all of them.
- **Saving web pages** into a project, which LiquidText imports from a browser.
- **Links beyond two highlights**: a note linked to a passage, one link to several passages, links with a name.
- **Three documents at once** (LiquidText allows three, five on Windows).
- **One comment on several passages at once**, in different documents.

- **Who has it:** LiquidText (Pro and Live tiers for most of the above); Hebbia and Harvey have cited workspaces of
  their own, built on AI answers rather than on a reader's own excerpts.
- **Fits with:** findings and the chronology could take cards from a board; the audit log already records every
  change to one.

## Later

- **Phone and tablet companions** for iPhone, iPad and Android phones and tablets, together: deciding what the
  assistant proposed, threads, reading and marking documents, and on the tablet the board beside the document with the
  Pencil or the S Pen. Set-up and admin stay on the desktop. A separate, closed-source product in its own repository;
  the server, desktop and shared-core changes it needs are built here. The plan is in
  [design/mobile-companion.md](design/mobile-companion.md).
- **A map** of the GPS positions in photographs. The app already reads them. Cellebrite, Belkasoft, Oxygen, Intella
  and i2 all show maps.
- **Speech:** tell speakers apart (Cellebrite has speaker attribution), offer a larger local Whisper model, and
  transcribe in more languages.
- **Scope beyond folders:** a date range or a list of custodians the tools enforce and the log records. Cellebrite's
  "Warrant-Bound Search" limits its AI to a warrant's scope.
- **Connections:** Google Drive, SharePoint, iManage and NetDocuments; Box, which is hidden today. An MCP server so
  Claude or Copilot can query a project, with every access audited under the person's name: Everlaw, Mary and
  MindBridge shipped this in 2026.
- **Forensic accounting:** take transactions out of bank statements with a link from each one to its source page,
  and trace the flow of funds. Valid8 and MindBridge do this. Needs spreadsheets first.
- **CiteSeal Cloud certifications:** buyers will ask for SOC 2 Type II, ISO 27001 and ISO 42001; government buyers
  for FedRAMP and CJIS.

## To decide

- **eDiscovery production:** redaction, Bates numbering, production sets, load files and privilege logs. Expected by
  litigation teams, but a large area with established products. Redaction would be a derived copy, since the app
  never changes the original.
- **Digital-forensics sources:** phone extractions, disk images and known-hash sets (NSRL, Project VIC). Magnet,
  Cellebrite, Belkasoft and Exterro own this. Importing their exported reports may be enough.

## Not planned

- **Recognizing faces, and verdicts on whether a picture, video or signature is genuine.** Belkasoft, Oxygen and
  Exterro recognize faces; Magnet and Cellebrite detect edited or generated media. Both go against the app's rule that
  the assistant reports what it sees as something to corroborate
  ([chapter 14](manual/14-file-types.md#pictures)).
- **Freehand ink, drawing with a finger, drawn comment boxes and a 32-color highlighter** (LiquidText): pen and tablet
  features. Area highlights and numbered points cover what a forensic review needs to mark without words.
- **Replacing a document with a newer version and keeping its notes** (LiquidText's Document Replace). It goes against
  the fingerprint of each document; a recorded link to the newer version ("is a later version of") fits the evidence
  record better.
- **Bookmarks, Zotero and Mendeley, and a second device as a second screen** (LiquidText). Phone and tablet apps are
  planned as companions to the desktop instead (under **Later**).
- **Making each document or board private within a shared project** (LiquidText Unlimited+). A project's members see
  what it holds; who sees what is decided by who is on the project.

## Products reviewed

| Product | Kind | Most relevant here |
|---|---|---|
| Relativity (RelativityOne, aiR) | eDiscovery, cloud | AI coding with rationale and citations; precision, recall and elusion; privilege logs; Case Strategy chronologies |
| Everlaw | eDiscovery, cloud | Deep Dive cited Q&A; Storybuilder; Workflows; MCP connectors; Everlaw for Word |
| DISCO | eDiscovery, cloud | Auto Review tagging with reasons; Cecilia Q&A, timelines, deposition summaries |
| Reveal, Logikcull | eDiscovery, cloud and on-premises | aji review; Brainspace concept search; threading, de-duplication, productions |
| Thomson Reuters CoCounsel | Legal AI, cloud | Tabular Analysis with verbatim columns; Timeline; deposition prep |
| Harvey | Legal AI, cloud | Vault Review Tables; workflows; Fact Graph |
| Lexis+ with Protégé | Legal AI, cloud | Vaults; shareable Skills; visual timelines |
| Hebbia | Document AI, cloud | Matrix grid with cited cells |
| Legora | Legal AI, cloud | Tabular Review; workflow templates; Wexler fact layer |
| Mary Technology | Fact management | Facts linked to page or line; human-only "verified"; contradictions and gaps |
| CaseMap+ AI, CaseFleet | Fact and chronology management | Fact chronologies linked to sources; proposed facts approved by a person |
| Clearbrief | Word add-in | Cite Check Report on drafts |
| Magnet (Axiom, Magnet One) | Digital forensics, desktop and cloud | Offline Copilot; media classifiers; video authentication |
| Cellebrite (Guardian, Pathfinder, Genesis) | Digital forensics, SaaS | Warrant-bound AI search; location maps; translation; speaker attribution |
| Belkasoft X (BelkaGPT) | Digital forensics, offline desktop | Offline LLM with cited artifacts; offline translation; many export formats |
| Oxygen Forensic Detective | Digital forensics, desktop | Social graph, maps, image categories |
| Nuix (Neo, Discover) | Investigations, SaaS and on-premises | AI agent with exportable steps; choice of LLM; entity extraction |
| Exterro (FTK, ARMOUR) | Digital forensics, desktop and on-premises | Agentic review with approval points; image concept search |
| Vound Intella | Investigations, desktop and server | Intella Assist on any OpenAI-compatible endpoint, every prompt logged |
| i2 Analyst's Notebook | Link analysis | Link, network and time analysis |
| MindBridge | Audit analytics, SaaS | Every ledger transaction scored; Benford analysis; MCP server |
| Valid8 | Forensic accounting, cloud | Transactions extracted with a link to their source; flow of funds |
| LiquidText | Reading and annotation, desktop and tablet | Workspace of excerpts beside the document; Ink Links; Pinch and Collapse; real-time collaboration |

### Sources

- LiquidText features, tiers and legal use (read on 5 December 2026): https://www.liquidtext.net/features,
  https://www.liquidtext.net/pricing-features, https://www.liquidtext.net/legal,
  https://www.liquidtext.net/enterprise, https://apps.apple.com/us/app/liquidtext/id922765270

- Relativity aiR for Review results and validation:
  https://help.relativity.com/RelativityOne/Content/Relativity/aiR_for_Review/aiR_for_Review_results.htm
- Relativity aiR for Case Strategy:
  https://www.lawnext.com/2026/01/relativity-launches-air-for-case-strategy-to-extract-and-organize-key-facts-using-generative-ai.html
- Everlaw Omni and MCP connectors:
  https://lawnext.com/2026/10/at-its-annual-summit-everlaw-unveils-omni-its-agentic-ai-suite-but-ceo-says-customers-are-even-more-excited-about-opening-its-platform-to-other-ai-tools.html
- DISCO Auto Review: https://csdisco.com/offerings/auto-review
- Reveal AI suite:
  https://www.revealdata.com/news/reveal-launches-powerful-agentic-ai-suite-automating-ediscovery-from-preservation-to-case-development
- Logikcull features: https://www.logikcull.com/features
- CoCounsel Tabular Analysis:
  https://www.thomsonreuters.com/en-us/posts/innovation/cocounsel-legal-august-2026-releases/
- Harvey Review Tables: https://www.harvey.ai/platform/review-tables
- Harvey Fact Graph: https://www.harvey.ai/blog/fact-graph-for-litigation-disputes-internal-investigations
- Hebbia Matrix: https://hebbia.com/blog/whats-new-april-disclosure-2026
- Legora Tabular Review: https://legora.com/product/tabular-review
- Mary Technology: https://www.marytechnology.com/
- CaseFleet pricing: https://www.casefleet.com/blog/advanced-ai-new-pricing
- Clearbrief Cite Check Report:
  https://www.lawnext.com/2025/12/clearbrief-launches-cite-check-report-to-give-law-firm-partners-an-audit-trail-against-ai-hallucinations.html
- Magnet AI:
  https://www.magnetforensics.com/news/magnet-forensics-unveils-magnet-ai-advancing-the-next-era-of-digital-investigative-intelligence/
- Cellebrite Genesis, autumn 2026:
  https://www.prnewswire.com/il/news-releases/genesis-momentum-powers-cellebrites-autumn-release-more-evidence-deeper-insight-broader-access-for-investigations-302914878.html
- Belkasoft X and BelkaGPT: https://belkasoft.com/x, https://belkasoft.com/belkagpt
- Nuix Neo AI agent: https://technode.global/prnasia/nuix-launches-agentic-ai-in-nuix-neo-with-audit-trail-built-in/
- Exterro ARMOUR on admissibility:
  https://abovethelaw.com/2026/07/agentic-ai-for-forensics-investigations-is-fast-auditable-and-about-to-bloody-daubert/
- Intella Assist:
  https://support.vound-software.com/help/en-us/3-faq/138-understanding-intella-assist-and-llm-integration
- MindBridge, September 2026:
  https://www.cpapracticeadvisor.com/2026/09/30/mindbridge-launches-new-ai-capabilities-for-finance-and-audit/190850/
- Valid8: https://valid8financial.com/use-cases/forensic-investigations
