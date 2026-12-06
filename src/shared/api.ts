import type { ReviewerProfile } from './personas';
import type {
  Annotation,
  Board,
  BoardItem,
  PassageLink,
  PassageLinkView,
  UnreadPassage,
  DocumentPartsFound,
  PartToSplit,
  PageLabelsRead,
  Theme,
  AppState,
  AuditEntry,
  AuditVerification,
  BatchJob,
  Chat,
  ChatMeta,
  CloudEntry,
  CloudPage,
  CloudProvider,
  CloudWorkspaceInput,
  Computer,
  Connection,
  EvidenceRecord,
  ExportFormat,
  Communications,
  MissingDocument,
  ExportResult,
  DocumentLink,
  FileIndex,
  FileLink,
  FileNotePatch,
  Fact,
  FactInput,
  FactPatch,
  ReviewCell,
  ReviewCellInput,
  ReviewTable,
  ReviewTableInput,
  ReviewTablePatch,
  Person,
  PersonInput,
  PersonPatch,
  Finding,
  FindingInput,
  FindingStatus,
  FrameGrab,
  FrameNote,
  HighlightColor,
  HighlightEntry,
  Member,
  MeaningSearchState,
  ModelPick,
  ModelProfile,
  ModelTestResult,
  MovableProject,
  MovePlan,
  RelocatePlan,
  MoveTarget,
  PageRegion,
  Project,
  ProviderModels,
  LiveStep,
  QueuedMessage,
  Role,
  DocumentHints,
  ScanWord,
  PageTable,
  DismissedTable,
  ThreadReply,
  ThreadTarget,
  SearchIndexStatus,
  SearchResult,
  SettingsPatch,
  SpeechModelState,
  Thinking,
  TriageReport,
  ViewedDocument,
} from './types';

// The contract between the screens and the main process: every call a screen can make. The main
// process registers each of them and checks what it is sent (src/main/apiArgs.ts).

export interface Api {
  getState(): Promise<AppState>;
  /** Opens a document in a window of its own, beside the main one. */
  openDocumentWindow(projectId: string, evidenceId: string, page?: number): Promise<void>;
  updateWorkspace(patch: { name?: string; currentMemberId?: string }): Promise<void>;
  saveMember(member: Omit<Member, 'id'> & { id?: string }): Promise<void>;
  removeMember(id: string): Promise<void>;

  saveSettings(patch: SettingsPatch): Promise<void>;
  /** Returns the id of the saved profile. */
  saveModelProfile(profile: Omit<ModelProfile, 'id' | 'hasKey'> & { id?: string }, apiKey?: string): Promise<string>;
  /** Sends one short request to the endpoint to prove the address, key and model id work. */
  testModelProfile(id: string): Promise<ModelTestResult>;
  /**
   * Ask an OpenAI-compatible endpoint which models it offers. With no apiKey, the key stored for
   * profileId is used. Not every endpoint supports this; it throws when one does not.
   */
  /** For Claude (`kind: 'anthropic'`) the base URL may be empty: the Anthropic API is asked. */
  listEndpointModels(input: {
    baseUrl: string;
    apiKey?: string;
    profileId?: string;
    kind?: 'anthropic';
  }): Promise<{ id: string; label?: string }[]>;
  removeModelProfile(id: string): Promise<void>;
  /** Owners: set or change the workspace's AI provider setup. With no apiKey, the setup keeps the key it has. */
  saveWorkspaceProvider(profile: Omit<ModelProfile, 'id' | 'hasKey'>, apiKey?: string): Promise<void>;
  /** Owners: remove the workspace's AI provider setup for everyone. */
  removeWorkspaceProvider(): Promise<void>;
  /** Owners: take on the setup CiteSeal staff offered. This computer stores it again under a new key it makes. */
  acceptProviderOffer(offerId: string): Promise<void>;
  declineProviderOffer(offerId: string): Promise<void>;

  /** Join a workspace server with a one-time invite link. */
  syncJoin(link: string, name: string): Promise<void>;
  /** Join by signing in with the organization's identity provider, where the server offers it. */
  syncJoinSso(serverUrl: string): Promise<void>;
  /** Create a workspace on CiteSeal Cloud and join it from this computer as its first owner. */
  syncCreateCloud(input: CloudWorkspaceInput): Promise<void>;
  /** Projects on this computer, set aside while a team workspace is open, that can be moved into it. */
  listMovableProjects(): Promise<MovableProject[]>;
  /** Save who reviews on this computer: organization, field and how they use the app. */
  setReviewer(profile: ReviewerProfile): Promise<void>;
  /** Show the app light, dark, or as the system is set. Kept on this computer. */
  setTheme(theme: Theme): Promise<void>;
  /** Open the folder on this computer that holds the app's data. */
  openDataFolder(): Promise<void>;
  /** Match the documents on record to files in the cloud folders chosen for the project's folders on this computer. */
  planMove(projectId: string, targets: Record<string, MoveTarget>): Promise<MovePlan>;
  /** Move a project from this computer into the team workspace. `leaveBehind` moves it even with documents not found. */
  moveProject(projectId: string, targets: Record<string, MoveTarget>, leaveBehind: boolean): Promise<void>;
  syncSignOut(): Promise<void>;
  /** Set the name and email this person is known by on this computer. */
  setProfile(profile: { name: string; email: string }): Promise<void>;
  /** Mark the welcome as done, so it is not shown again. */
  finishWelcome(): Promise<void>;
  /** Owners: add a person. Returns the one-time link to send them. */
  inviteMember(input: { name: string; email: string; role: Role }): Promise<string>;
  /** A one-time link that adds another computer for a member (yourself by default). */
  inviteComputer(memberId?: string): Promise<string>;
  listComputers(): Promise<Computer[]>;
  /** Tell online teammates that this person is typing in a review. Does nothing for a project that is not shared. */
  notifyTyping(projectId: string, chatId: string): Promise<void>;
  setComputerVerified(deviceId: string, verified: boolean): Promise<void>;
  /** CiteSeal Cloud: whether a phone or tablet can be paired with this workspace, and if not, why. */
  mobileAvailable(): Promise<{ available: boolean; reason?: string }>;
  /** Start pairing one of your own phones or tablets: the QR code it scans, and when the code stops working. */
  pairMobile(): Promise<{ qr: string; expiresAt: string }>;
  /** The phone or tablet that joined since pairing began, with the code to compare; null until it has. */
  pairedMobile(): Promise<{ deviceId: string; code: string; name?: string; kind?: 'phone' | 'tablet' } | null>;
  /** Stop waiting for a phone or tablet to join. */
  endMobilePairing(): Promise<void>;
  /** Run messages sent from your own phone or tablet on this computer at once, in the background. */
  setAnswerFromPhone(on: boolean): Promise<void>;

  connectCloud(provider: CloudProvider): Promise<Connection>;
  removeConnection(id: string): Promise<void>;
  listCloudFolder(connectionId: string, folderRef: string | null, cursor?: string): Promise<CloudPage>;

  createProject(input: { name: string; description: string }): Promise<Project>;
  updateProject(id: string, patch: { name?: string; description?: string; memberIds?: string[] }): Promise<void>;
  /** Owner only. Deletes the project and everything kept for it; for a shared project, for every member. The audit log keeps its entries. */
  deleteProject(id: string): Promise<void>;
  addSource(projectId: string, connectionId: string, root: CloudEntry | null): Promise<void>;
  /** Asks the person to choose a folder on this computer and adds it to the project. False when they cancel. */
  addLocalFolder(projectId: string): Promise<boolean>;
  removeSource(projectId: string, sourceId: string): Promise<void>;
  /**
   * For a cloud folder whose documents are now somewhere else (moved within the account, or the account no
   * longer connected here): find each document on record in `target` by its fingerprint. Changes nothing.
   */
  planRelocateSource(projectId: string, sourceId: string, target: MoveTarget): Promise<RelocatePlan>;
  /** Point the folder and the documents found at `target`, and record it in the log. Fingerprints are kept. */
  relocateSource(
    projectId: string,
    sourceId: string,
    target: MoveTarget,
  ): Promise<{ relocated: number; notFound: number }>;

  listChats(projectId: string): Promise<ChatMeta[]>;
  /** The pages this project's models were not sent because a provider refused them, and whether each was read since. */
  unreadPassages(projectId: string): Promise<UnreadPassage[]>;
  /** The model profile that reads, in this project, what the session's model's provider refuses. Null: none. */
  backupReader(projectId: string): Promise<string | null>;
  setBackupReader(projectId: string, modelProfileId: string | null): Promise<void>;
  /**
   * Changes the project's choices of model on this computer, each a provider's model profile and one of its models; a
   * field given as null goes back to the default (for `backup`, to none).
   */
  setProjectModels(
    projectId: string,
    patch: {
      model?: ModelPick | null;
      vision?: ModelPick | null;
      backup?: ModelPick | null;
      transcribeFrom?: 'ocr' | 'pictures' | null;
    },
  ): Promise<void>;
  /** `modelId` picks one of the provider's models other than the one the profile was set up with. */
  createChat(projectId: string, modelProfileId: string, modelId?: string): Promise<ChatMeta>;
  getChat(chatId: string): Promise<Chat>;
  /** thinking: how hard the model thinks for this message; left out, the profile's own setting applies. */
  /** Sends the message, or, while the assistant is answering, queues it to go out when it has finished. */
  sendMessage(chatId: string, text: string, opts?: { thinking?: Thinking }): Promise<{ queued: boolean }>;
  cancelRun(chatId: string): Promise<void>;
  /** The messages waiting in this session. */
  listQueued(chatId: string): Promise<QueuedMessage[]>;
  /** What the assistant has written so far in the step it is taking now, or null when nothing is being written. */
  liveStep(chatId: string): Promise<LiveStep | null>;
  /** Answer a question a helper of this session put to the reviewer, when the assistant could not answer it. */
  answerHelper(chatId: string, questionId: string, text: string): Promise<void>;
  /** Take a waiting message out of the queue before it is sent. */
  removeQueued(chatId: string, id: string): Promise<void>;
  /** After a stop: send the queue's first message now, and the rest after it. */
  resumeQueue(chatId: string): Promise<void>;
  /**
   * Open a session to the project's owners and reviewers, or close it again. Only its starter can.
   * Sharing gives them this session's model, its API key and the cloud sign-ins for the project's
   * folders, encrypted so that only their computers can read them.
   */
  setChatShared(chatId: string, shared: boolean): Promise<void>;
  /** Give a session a new name. Only its starter can, and not while it is shared or answering. */
  renameChat(chatId: string, title: string): Promise<void>;
  /** Put a session away, or bring it back. Only its starter can; nothing in it is deleted. */
  setChatArchived(chatId: string, archived: boolean): Promise<void>;
  /** The screen shows this shared session (or no longer does): watch its queue, and run what is this computer's to run. */
  watchChat(chatId: string, open: boolean): Promise<void>;

  listFindings(projectId: string): Promise<Finding[]>;
  /** Every highlight in the project, newest first, with the name of the document each is in. */
  listHighlights(projectId: string): Promise<HighlightEntry[]>;
  /** Check every acquired document against the others: copies, versions, shared numbers and sums, and points about single files. */
  /**
   * The automated checks. With `download`, every file in the project's folders that is new or changed is downloaded,
   * fingerprinted, recorded as evidence and read into the search index first; then every document on record is
   * checked against the others. `readFolders` reads only folders on this computer first (as when a folder is added).
   */
  crossCheckFiles(projectId: string, opts?: { readFolders?: boolean; download?: boolean }): Promise<TriageReport>;
  /** The project's latest cross-check on this computer, or null if it has never been run here. */
  lastCrossCheck(projectId: string): Promise<TriageReport | null>;
  /** How far a cross-check running on this computer has got, or null when none is running. */
  crossCheckProgress(projectId: string): Promise<{ done: number; total: number; step: string } | null>;
  setFindingStatus(findingId: string, status: FindingStatus): Promise<void>;
  /**
   * Change a finding's title, summary or severity; its quotations stay as they are. One a person wrote stays confirmed
   * in their name when they change it; anyone else's goes back to proposed, to be confirmed as it now reads.
   */
  editFinding(
    findingId: string,
    patch: { title?: string; summary?: string; severity?: Finding['severity'] },
  ): Promise<Finding>;
  /** Delete a finding. The audit log keeps it whole. */
  deleteFinding(findingId: string): Promise<void>;
  addFinding(projectId: string, input: FindingInput): Promise<Finding>;
  /** The project's chronology, earliest first. */
  listFacts(projectId: string): Promise<Fact[]>;
  /** A fact a person adds to the chronology. Each quote is checked word for word; it starts confirmed in their name. */
  addFact(projectId: string, input: FactInput): Promise<Fact>;
  setFactStatus(factId: string, status: FindingStatus): Promise<void>;
  /**
   * Set several facts of one project to a status at once, such as confirming every proposed fact shown. Each is
   * logged on its own, noting how many were set together. Returns how many changed.
   */
  setFactsStatus(projectId: string, factIds: string[], status: FindingStatus): Promise<number>;
  /**
   * Change a fact's date, statement, people or issues; its quotations stay as checked. Anyone else's fact goes
   * back to proposed; one of your own stays confirmed in your name.
   */
  editFact(factId: string, patch: FactPatch): Promise<Fact>;
  /** The project's review tables, oldest first. */
  listReviewTables(projectId: string): Promise<ReviewTable[]>;
  /** The answers in a review table, one per document and question answered. */
  listReviewCells(tableId: string): Promise<ReviewCell[]>;
  /** A new review table: its questions, and the files in the project's folders to ask them of, by key. */
  createReviewTable(projectId: string, input: ReviewTableInput): Promise<ReviewTable>;
  /**
   * Rename a table, change its questions or its documents. Answers to a question taken out, or of a document
   * taken out, are deleted; answers to a question asked differently stay, shown as answers to the earlier question.
   */
  editReviewTable(tableId: string, patch: ReviewTablePatch): Promise<ReviewTable>;
  deleteReviewTable(tableId: string): Promise<void>;
  /** Give rows of a table to a member of its project to answer and check, or to nobody (null). Logged and shared. */
  assignRows(tableId: string, rowKeys: string[], memberId: string | null): Promise<ReviewTable>;
  /**
   * Set cells of one table to a status, such as confirming every proposed answer shown. Each is logged on its own.
   * An answer to an earlier wording of its question is not confirmed. Returns how many changed.
   */
  setCellsStatus(tableId: string, cellIds: string[], status: FindingStatus): Promise<number>;
  /**
   * A person's own answer for a cell, confirmed in their name. Quotes are checked word for word against the row's file
   * (opened now if no one has yet) or a text made from it, such as the text OCR read from a scan.
   */
  answerCell(tableId: string, columnId: string, rowKey: string, input: ReviewCellInput): Promise<ReviewCell>;
  /** The table as an Excel workbook (the grid, every quotation, and the questions) or the grid as CSV. */
  exportReviewTable(tableId: string, format: 'xlsx' | 'csv'): Promise<ExportResult | null>;
  /** Who's who: the project's people and organizations, by name. */
  listPeople(projectId: string): Promise<Person[]>;
  /** Someone a reviewer adds to who's who. Each quote is checked word for word; it starts confirmed in their name. */
  addPerson(projectId: string, input: PersonInput): Promise<Person>;
  setPersonStatus(personId: string, status: FindingStatus): Promise<void>;
  /**
   * Change an entry's name, kind, role, other names or note; its quotations stay as checked. Anyone else's entry goes
   * back to proposed unless only the note changed; one of your own stays confirmed in your name.
   */
  editPerson(personId: string, patch: PersonPatch): Promise<Person>;
  listEvidence(projectId: string): Promise<EvidenceRecord[]>;
  verifyEvidence(projectId: string): Promise<{ checked: number; failed: string[]; unreachable: number }>;
  /** Open a document in the viewer. Recorded as an access, like any other reading of it. *
   * A mailbox of more messages than are shown at once is sent a stretch at a time (`ViewedDocument.mailbox`):
   * `messagesFrom` is the first message of the stretch wanted, from 0; the first stretch when not given.
   */
  viewDocument(projectId: string, evidenceId: string, options?: { messagesFrom?: number }): Promise<ViewedDocument>;
  /**
   * Open a document that was saved with a password to open, with the password. The password is checked against
   * the document first: it throws when it does not open it. A password that does is kept for the project on this
   * computer, encrypted, so every document of the project it opens is read from then on, here, by search and by
   * the assistant. The document then reads as any other: `viewDocument` gives it.
   */
  unlockDocument(projectId: string, evidenceId: string, password: string): Promise<void>;
  /**
   * For a scanned page read by OCR: each line's words with their boxes, as fractions of the page as it is shown
   * (for a PDF, the part of the page inside its crop box, turned as the page says; the words are kept as places in
   * the page's picture, which is often a little larger, and are carried to the page here).
   * Null when the page has its own text or no picture to read.
   */
  scanWords(projectId: string, evidenceId: string, page: number): Promise<ScanWord[][] | null>;
  /**
   * What the document's reading says about it (pages text recognition was unsure of, pages with tables, how many
   * documents it looks like it holds), for a screen that opened it before its text was read. Reads nothing: empty
   * until the reading is done.
   */
  documentHints(projectId: string, evidenceId: string): Promise<DocumentHints>;
  /**
   * The tables found on a page text recognition read, as they were kept when the document was read, less any a person
   * dismissed as not a table; an empty list when the page has none (or the document was read by an earlier way of
   * reading).
   */
  pageTables(projectId: string, evidenceId: string, page: number): Promise<PageTable[]>;
  /** One of the page's tables (`index` from 0, as `pageTables` lists them) as CSV text, for the clipboard. */
  pageTableCsv(projectId: string, evidenceId: string, page: number, index: number): Promise<string>;
  /**
   * One of the page's tables saved as an Excel workbook where the person chooses. Logged. Null when they cancel.
   */
  exportPageTable(projectId: string, evidenceId: string, page: number, index: number): Promise<ExportResult | null>;
  /** The tables a person dismissed as not tables on a page, each with what is needed to show it as a table again. */
  dismissedTables(projectId: string, evidenceId: string, page: number): Promise<DismissedTable[]>;
  /**
   * Says that one of the page's tables (`index` from 0, as `pageTables` lists them) is not a table: from then on the
   * page reads as plain lines there, for everyone on the project. Owner or reviewer. Logged. It can be undone.
   */
  dismissTable(projectId: string, evidenceId: string, page: number, index: number): Promise<void>;
  /** Shows a dismissed table as a table again (`dismissalId` from `dismissedTables`). Owner or reviewer. Logged. */
  restoreTable(projectId: string, evidenceId: string, dismissalId: string): Promise<void>;
  /** A screen has a document open (true) or has closed it (false). While it is open its copy is kept, so it is not fetched again. */
  keepOpen(projectId: string, evidenceId: string, open: boolean): Promise<void>;
  /** Make a fixed PDF from a text document so it can be highlighted and commented on. Returns the new record's id. */
  freezeDocument(projectId: string, evidenceId: string): Promise<string>;
  /**
   * Unpack an attachment of an email (`part` as EmailView names it) as a document of its own, linked to the email,
   * or find it unpacked already. Opening the email is recorded as an access. Returns the attachment's record id.
   */
  openEmailAttachment(projectId: string, evidenceId: string, part: string): Promise<string>;
  /**
   * Ask a model (`profileId`) whether a finding's quotations, each sent with the words around it, support what the
   * finding says, and for the strongest reading against it. Kept on the finding as the model's reading; logged as a
   * model call. Returns the finding.
   */
  /** `modelId` is one of the profile's provider's models; left out, the profile's own. */
  secondCheckFinding(findingId: string, profileId: string, modelId?: string): Promise<Finding>;
  /**
   * Who wrote to whom: the messages of the emails, mailboxes, attachments and printed threads the project has read,
   * each counted once, grouped into conversations, and matched to the who's who.
   */
  listCommunications(projectId: string): Promise<Communications>;
  /**
   * Documents the project's documents name (a file name, or an exhibit, annex or schedule by number) that are not
   * among the files in its folders, with where each is mentioned. From the documents read so far.
   */
  listMissingDocuments(projectId: string): Promise<MissingDocument[]>;
  /**
   * Have a model write a scan or photograph out as Markdown in the original's layout, one page picture per call,
   * and keep it as evidence under the original. Returns the new record's id.
   */
  /**
   * Makes a Markdown transcript of a scan, from pictures of its pages or from its OCR text. From OCR
   * text, a formatted PDF of the transcript is made too and its id returned; otherwise the transcript's.
   */
  transcribeDocument(
    projectId: string,
    evidenceId: string,
    profileId: string,
    from?: 'pictures' | 'ocr',
    /** Which of the provider's models; left out, the profile's own. */
    modelId?: string,
  ): Promise<string>;
  /**
   * Throws away what was read from a PDF, picture or HEIC photograph and reads it again by text recognition. Two
   * asking at once share one reading. Only an original can be read again, not a copy the app made.
   */
  readAgain(projectId: string, evidenceId: string): Promise<void>;
  /**
   * Delete a transcript the app made (formatted, or of speech), and the findings that cite it, each recorded in the
   * audit log. Refused while a chronology fact, person or review table answer that is not rejected, or a highlight,
   * still rests on it.
   */
  deleteTranscript(projectId: string, evidenceId: string): Promise<void>;
  /**
   * Where the documents inside a PDF seem to start and end (an exhibit volume's cover, separators and exhibits), for a
   * person to confirm or correct. Reads the PDF's text if it has not been read yet (once, as opening it does), then
   * weighs exhibit stamps, bookmarks, repeated pages and, weakly, changes of page kind and size. Changes nothing:
   * nothing is split until `splitDocument` is called. Only an original PDF; for anything else `unavailable` says why.
   */
  findDocumentParts(projectId: string, evidenceId: string): Promise<DocumentPartsFound>;
  /**
   * Makes each of `parts` (pages from 1, inclusive) a document of its own: a new PDF of just those pages, linked to
   * the file, read from the file's own reading (nothing is read a second time) and able to be labeled, linked and
   * cited by itself. Returns the parts' records in the order given. A range already made is returned as it is, with
   * its name unchanged; a title for it is a label to give the part afterwards. Ranges may not overlap one another or a
   * part made earlier from other pages, and may not reach the page CiteSeal appends to exports. Only an original
   * PDF that is not encrypted. Needs permission to change the project. Logged, with who proposed each boundary.
   */
  splitDocument(projectId: string, evidenceId: string, parts: PartToSplit[]): Promise<EvidenceRecord[]>;
  /**
   * Sends a picture of each of `pages` of a PDF (from 1) to a model that reads pictures, and asks for the exhibit
   * label on each exactly as stamped or written ("State's Exhibit 302"), or nothing where the page shows none. What
   * comes back is a suggestion for the review of a split: nothing is changed. A page that fails (no picture on it,
   * a refused or unclear answer) is returned with `failed` and does not lose the others; a model that cannot be
   * reached throws the provider's sentence. Every picture sent is logged as a model call with the picture it
   * carried. Progress arrives as "progress" events for the job "read-labels:<evidenceId>" (step "Reading page 164").
   * Needs permission to change the project, as `splitDocument` does.
   */
  readPartLabels(
    projectId: string,
    evidenceId: string,
    profileId: string,
    pages: number[],
    modelId?: string,
  ): Promise<PageLabelsRead>;
  /** Stops the reading of labels under way for a file, keeping what was read so far. */
  cancelReadingLabels(evidenceId: string): Promise<void>;
  /** Sends the pages as one batch, answered within 24 hours for less. The copy is saved when the answers come back. */
  batchTranscribe(
    projectId: string,
    evidenceId: string,
    profileId: string,
    from: 'pictures' | 'ocr',
    modelId?: string,
  ): Promise<BatchJob>;
  /** Asks the services for news of every waiting batch now, instead of at the next regular check. */
  checkBatches(): Promise<void>;
  cancelBatch(jobId: string): Promise<void>;
  dismissBatchJob(jobId: string): Promise<void>;
  /** Keep a still picture captured from a video at a moment, as a document derived from it. `jpeg` is base64. */
  captureFrame(projectId: string, input: { evidenceId: string; atSeconds: number; jpeg: string }): Promise<FrameGrab>;
  /** Change the comment on a captured frame, or the notes placed on it. */
  saveFrameGrab(projectId: string, input: { id: string; comment?: string; notes?: FrameNote[] }): Promise<FrameGrab>;
  removeFrameGrab(projectId: string, grabId: string): Promise<void>;
  /** A captured frame's picture, as a data address. */
  frameImage(projectId: string, grabId: string): Promise<string>;
  saveAnnotation(
    projectId: string,
    input: {
      id?: string;
      evidenceId: string;
      page: number;
      quote: string;
      region?: PageRegion;
      point?: { x: number; y: number };
      color: HighlightColor;
      comment: string;
      /** All its tags. Left out, the tags it has stay. */
      tags?: string[];
    },
  ): Promise<Annotation>;
  removeAnnotation(projectId: string, annotationId: string): Promise<void>;
  /** The tags given to the project's highlights, with how many highlights have each, most used first. */
  listHighlightTags(projectId: string): Promise<{ tag: string; count: number }[]>;
  /** The project's passage links with both their ends; with highlight ids, only the links that touch one of them. */
  listPassageLinks(projectId: string, annotationIds?: string[]): Promise<PassageLinkView[]>;
  /** Link two highlighted passages, saying why if wished. Owners and reviewers only. */
  linkPassages(
    projectId: string,
    fromAnnotationId: string,
    toAnnotationId: string,
    note?: string,
  ): Promise<PassageLink>;
  unlinkPassages(projectId: string, linkId: string): Promise<void>;
  /** The project's boards of highlights and notes, oldest first. */
  listBoards(projectId: string): Promise<Board[]>;
  /** Make a board, empty or with the cards given. */
  createBoard(projectId: string, name: string, items?: BoardItem[]): Promise<Board>;
  /** Change a board's name, or its cards (all of them, as laid out). */
  saveBoard(projectId: string, input: { id: string; name?: string; items?: BoardItem[] }): Promise<Board>;
  deleteBoard(projectId: string, boardId: string): Promise<void>;
  /** Reply in the thread under a highlight or a captured frame. Owners and reviewers only. */
  replyToThread(projectId: string, target: ThreadTarget, body: string): Promise<ThreadReply>;
  /** Change one's own reply. */
  editThreadReply(projectId: string, replyId: string, body: string): Promise<ThreadReply>;
  /** Delete one's own reply. It stays in the thread as deleted, and in the audit log as it was. */
  deleteThreadReply(projectId: string, replyId: string): Promise<void>;
  /** Mark a thread resolved, or open it again. */
  resolveThread(projectId: string, target: ThreadTarget, resolved: boolean): Promise<void>;
  /**
   * Search the project's documents. Cloud folders are searched by their provider, with nothing downloaded;
   * folders on this computer are read once, which records each file as evidence, and searched from kept text.
   */
  searchProject(projectId: string, query: string): Promise<SearchResult>;
  /** Acquire one file from a source as evidence so it can be opened in the viewer. Returns the record's id. */
  openSourceFile(projectId: string, sourceId: string, fileRef: string): Promise<string>;
  /** Opens a project's cloud folder on its provider's website, in the browser. */
  openSourceFolder(projectId: string, sourceId: string): Promise<void>;
  searchIndexStatus(projectId: string): Promise<SearchIndexStatus>;
  /** Delete the text kept for searching folders on this computer. The next search reads those files again. */
  deleteSearchIndex(projectId: string): Promise<void>;
  listFileIndex(projectId: string): Promise<FileIndex>;
  /** The links of the file a document belongs to: those stated, and those mentions make. */
  documentLinks(projectId: string, evidenceId: string): Promise<DocumentLink[]>;
  /** Set a file's labels by hand. Fields left out are unchanged; an empty string clears one. */
  saveFileNote(projectId: string, key: string, patch: FileNotePatch): Promise<void>;
  /** Label the file a document came from, whether or not it has been labeled before. */
  saveDocumentNote(projectId: string, evidenceId: string, patch: FileNotePatch): Promise<void>;
  /**
   * Record how the file a document came from relates to another of the project's files, named by its key in
   * the file list: "this file [relation] that file". `note` gives the grounds.
   */
  addFileLink(projectId: string, evidenceId: string, toKey: string, relation: string, note?: string): Promise<FileLink>;
  removeFileLink(projectId: string, linkId: string): Promise<void>;
  /** Choose files on this computer and add them to the project. They are copied into the app's own folder and go nowhere else. Returns their names. */
  uploadFiles(projectId: string): Promise<string[]>;
  /** Change which model answers from now on in a review. */
  setChatModel(chatId: string, modelProfileId: string, modelId?: string): Promise<void>;
  /** For each connected provider, the models it offers. A provider that cannot be asked lists only its configured model. */
  listProviderModels(): Promise<ProviderModels[]>;
  listAudit(projectId: string | null, limit: number): Promise<AuditEntry[]>;
  /**
   * For each model profile on this computer, how many times its provider refused what it was sent in this project,
   * from the project's audit log. Profiles never refused are left out.
   */
  refusalsByProfile(projectId: string): Promise<Record<string, number>>;
  /**
   * Verify a project's own chain of entries (its shared log, for a shared project); without a project, the whole
   * workspace's log and every shared project's.
   */
  verifyAudit(projectId?: string): Promise<AuditVerification>;
  /**
   * Saves the review where the person chooses and returns where it went and its SHA-256 (the same one
   * the audit log records), or null if they cancel.
   * "pdf": a report to read, with findings, documents, models and their providers' data policies, every
   * conversation and the audit trail. "docx": the same report as a Word document. "xlsx": the findings and their
   * quotations as a workbook. "json": the same records as data, without conversations.
   */
  exportProject(projectId: string, format?: ExportFormat): Promise<ExportResult | null>;
  /** Shows a file this app exported in the system's file manager. Refuses any other path. */
  showExportedFile(file: string): Promise<void>;
  /** Whether the speech model is on this computer, and how big the download is if it is not. */
  speechModel(): Promise<SpeechModelState>;
  /** Search by meaning on this computer: whether it is on, and how far its documents have got. */
  meaningSearch(): Promise<MeaningSearchState>;
  /**
   * Turns search by meaning on (fetching its model the first time, with progress as "meaning-model" events) or off
   * (its vectors are deleted; the model stays). Progress of the documents comes as "meaning-index" events.
   */
  setMeaningSearch(on: boolean): Promise<MeaningSearchState>;
  /** Fetches the speech model, once, after the person agreed to it. Progress arrives as "progress" events for the job "speech-model". */
  downloadSpeechModel(): Promise<SpeechModelState>;
  /**
   * Writes out the speech in a sound recording or a video, on this computer or, given `profileId`, on that model
   * connection's server, and keeps it as evidence under the original. Returns the new record's id. Progress arrives for the job "speech:<evidenceId>".
   */
  transcribeSpeech(projectId: string, evidenceId: string, language: string, profileId?: string): Promise<string>;
  /** Stops a speech transcript that is being made. */
  cancelSpeech(evidenceId: string): Promise<void>;
  /** Put away a finished, stopped or failed transcription, so it no longer shows. */
  dismissSpeechJob(evidenceId: string): Promise<void>;
  /**
   * Saves a document's comments where the person chooses. "pdf" (the default): for a PDF, the original with its
   * highlights drawn on and numbered, followed by the comments and findings; otherwise the comments and findings
   * alone. "docx": the comments and findings as a Word document, without the document's pages.
   * pictures: area highlights as PNG data addresses; places: where each quoted highlight sits on its
   * page; both by highlight id. Returns where it went and its SHA-256 (as logged), or null if canceled.
   */
  exportDocumentReview(
    projectId: string,
    evidenceId: string,
    extras?: { pictures?: Record<string, string>; places?: Record<string, PageRegion[]> },
    format?: 'pdf' | 'docx',
  ): Promise<ExportResult | null>;
  /**
   * Saves one session where the person chooses, as a PDF (the default) or a Word document: every message, every
   * reply and every step the assistant took with its result. Returns where it went and its SHA-256 (as logged), or
   * null if canceled.
   */
  exportChat(chatId: string, format?: 'pdf' | 'docx'): Promise<ExportResult | null>;
  /** Save the chronology as a PDF to read or a CSV file for a spreadsheet. Null when the person cancels. */
  exportChronology(projectId: string, format: 'pdf' | 'docx' | 'csv'): Promise<ExportResult | null>;
  /** Saves a copy of a document the app made (checked against its fingerprint) where the person chooses. Returns the path, or null if canceled. */
  saveCopyOf(projectId: string, evidenceId: string): Promise<string | null>;
  /**
   * Saves a scanned PDF where the person chooses, as it can be searched: its own pages with the words text
   * recognition read laid over them as hidden text, so any PDF reader can search, select and copy the text while the
   * pages still show the scan. Made now from the words kept beside the document and stored nowhere else; the
   * original is not changed. Only a PDF the recognizer read: an original, or a part of one. Logged with the saved
   * file's fingerprint and the original's. Returns the path, or null if canceled.
   */
  saveSearchablePdf(projectId: string, evidenceId: string): Promise<string | null>;
  /** Shows the file a saved document was written to in a folder on this computer, in the system's file manager. */
  showSavedFile(evidenceId: string): Promise<void>;
}

/**
 * The methods that change nothing, on this computer or on the workspace server. Every other method
 * counts as the person having done something, so the next screen fetches teammates' changes before
 * it shows anything. A new method is a change until it is listed here.
 */
export const API_READS: ReadonlySet<keyof Api> = new Set<keyof Api>([
  'openDataFolder',
  'getState',
  'scanWords',
  'documentHints',
  'pageTables',
  'dismissedTables',
  'pageTableCsv',
  'keepOpen',
  'openDocumentWindow',
  'testModelProfile',
  'listEndpointModels',
  'listProviderModels',
  'listMovableProjects',
  'planMove',
  'planRelocateSource',
  'listComputers',
  'notifyTyping',
  'listCloudFolder',
  'listChats',
  'unreadPassages',
  'backupReader',
  'getChat',
  'cancelRun',
  'listQueued',
  'liveStep',
  'listFindings',
  'listFacts',
  'listReviewTables',
  'listReviewCells',
  'listPeople',
  'listCommunications',
  'listMissingDocuments',
  'listHighlights',
  'listHighlightTags',
  'listPassageLinks',
  'listBoards',
  'lastCrossCheck',
  'crossCheckProgress',
  'listEvidence',
  'verifyEvidence',
  'viewDocument',
  'findDocumentParts',
  'readPartLabels',
  'cancelReadingLabels',
  'frameImage',
  'speechModel',
  'meaningSearch',
  'searchProject',
  'openSourceFolder',
  'searchIndexStatus',
  'listFileIndex',
  'documentLinks',
  'listAudit',
  'refusalsByProfile',
  'verifyAudit',
  'showExportedFile',
  'showSavedFile',
]);

/**
 * What the main process tells the screens when something they show may be out of date. "team" is
 * anything at all (members, projects, keys, the connection); the others name one project and the
 * part of it that moved: its log (findings, evidence records, labels, cross-checks), its list of
 * sessions, or the files found in its folders.
 */
export type StateChange = { scope: 'team' } | { scope: 'project' | 'chats' | 'files'; projectId: string };

/** Whether a change is one a screen showing these parts of this project should fetch again for. */
export function changeTouches(
  change: StateChange,
  projectId: string,
  parts: ('project' | 'chats' | 'files')[],
): boolean {
  return change.scope === 'team' || (change.projectId === projectId && parts.includes(change.scope));
}
