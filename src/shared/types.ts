import type { ThreadMessage } from './thread';
import type { ReviewerProfile } from './personas';
// Domain types shared by the main process, the preload bridge and the renderer.

export type CloudProvider = 'dropbox' | 'onedrive' | 'box';
/** The providers a person can connect now. Box is hidden; connections made earlier keep working. */
export const OFFERED_CLOUD_PROVIDERS: CloudProvider[] = ['dropbox', 'onedrive'];
/** Where a project's documents can come from: a cloud drive, or a folder on this computer. */
export type SourceProvider = CloudProvider | 'local';
export const CLOUD_LABEL: Record<SourceProvider, string> = {
  dropbox: 'Dropbox',
  onedrive: 'OneDrive',
  box: 'Box',
  local: 'This computer',
};

export type Role = 'owner' | 'reviewer' | 'viewer';

export interface Member {
  id: string;
  name: string;
  email: string;
  role: Role;
  /** Only set for members that come from a workspace server: invited people have not signed in yet. */
  status?: 'active' | 'invited';
}

export interface Workspace {
  name: string;
  members: Member[];
  /** The local profile acting in this copy of the app. There is no sign-in yet. */
  currentMemberId: string;
}

// ---------- AI model providers ----------

export type ModelKind = 'anthropic' | 'openai-compatible';
/** How hard the model thinks before answering. 'off' asks it not to; the others set its effort where the provider takes one. */
export type Theme = 'system' | 'light' | 'dark';
export type Thinking = 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export const THINKING_ORDER: Thinking[] = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/**
 * The id under which the workspace's AI provider setup appears among model profiles. It is held in
 * memory only, read from the workspace server, and set under Settings › AI models by an owner.
 */
export const WORKSPACE_PROFILE_ID = 'workspace';

/** The workspace's AI provider setup, as the screens see it. The API key never leaves the main process. */
export interface WorkspaceProviderState {
  /** Whether this person can use a workspace setup at all: on CiteSeal Cloud (whose server offers it), as an owner or reviewer. */
  available: boolean;
  setup: (Omit<ModelProfile, 'id' | 'hasKey'> & { hasKey: boolean }) | null;
  updatedAt?: string;
  updatedBy?: string;
  /** Someone who held the key lost access; an owner's app makes a new one the next time it refreshes. */
  rekeyNeeded?: boolean;
  /** Why the setup could not be read on this computer, in words. */
  error?: string;
  /** Owners only: a setup offered by CiteSeal staff, waiting to be accepted or declined. */
  offer?: {
    id: string;
    createdBy: string;
    createdAt: string;
    /** What it would set, without its key. Null when this computer cannot open it. */
    setup: Omit<ModelProfile, 'id' | 'hasKey'> | null;
    hasKey: boolean;
    error?: string;
  } | null;
}

/** A list of a provider's models, and whether it is the only ones offered or the ones left out. */
export interface ModelList {
  mode: 'allowed' | 'removed';
  models: string[];
}

export interface ModelProfile {
  id: string;
  name: string;
  kind: ModelKind;
  model: string;
  /** Required for openai-compatible; optional gateway override for anthropic. */
  baseUrl?: string;
  effort?: Effort;
  /**
   * What the workspace owner attests about this endpoint's data handling
   * (for example "ZDR agreement signed 2026-10" or "self-hosted, on-prem").
   * The app records it with every model call; it cannot verify it.
   */
  dataPolicy: string;
  /**
   * OpenRouter only: every request asks to be routed solely to hosts with a zero-data-retention
   * policy, and fails when none serves the model. It rests on what each host declares.
   */
  zdrOnly?: boolean;
  /**
   * How many tokens the model takes in one request, as whoever set it up says. Overrides what the provider's model
   * list said and what is assumed from the model's name. Unset: those decide.
   */
  contextWindow?: number;
  /** The share of the window, in percent, at which a session is summarized for the model. Unset: COMPACT_PERCENT, capped. */
  compactPercent?: number;
  /**
   * OpenAI-compatible only: what the service returns as the model's thinking is not read, for a service that sends
   * it encrypted. It is not shown, kept with the session or shared; the audit log records only its length and hash.
   */
  skipReasoning?: boolean;
  /**
   * The workspace setup only: which of the provider's models are offered beside the setup's own. 'allowed': only the
   * ones listed. 'removed': every model the provider lists except those. Unset: only the setup's own model.
   */
  modelList?: ModelList;
  /** The workspace setup only: names shown in place of model ids, by model id ("DeepSeek (fast)"). */
  modelAliases?: Record<string, string>;
  /** Computed: whether an API key is stored for this profile. */
  hasKey?: boolean;
}

export interface CloudAppConfig {
  dropbox: { clientId: string };
  onedrive: { clientId: string; tenant: string };
  box: { clientId: string; hasSecret?: boolean };
}

/** The workspace server this computer is connected to. An empty string means none. */
export interface SyncConfig {
  serverUrl: string;
}

export interface SyncState {
  signedIn: boolean;
  /**
   * local = not connected; connecting = connected, and the first fetch since the app started has not finished;
   * online = in step with the server; offline = showing the last copy fetched; error = the server refused.
   */
  status: 'local' | 'connecting' | 'online' | 'offline' | 'error';
  message?: string;
  /** Log entries recorded on this computer and not yet accepted by the server. */
  pendingAuditEvents: number;
  /** True while the workspace server's change notices are arriving, so the screens need not keep asking. */
  notices?: boolean;
  server?: string;
  team?: string;
  /** Twelve digits that identify this computer's keys. A teammate confirms them before sharing a project with it. */
  deviceCode?: string;
}

/** A computer registered with the workspace server, as seen from this one. */
export interface Computer {
  deviceId: string;
  memberId: string;
  memberName: string;
  /** Read aloud by its user and compared with what is shown here. */
  code: string;
  /** Confirmed on this computer. Project keys are only handed to verified computers. */
  verified: boolean;
  thisComputer: boolean;
  addedAt: string;
  /** A phone or tablet, as CiteSeal Cloud lists it; absent for a computer. */
  mobile?: { kind: 'phone' | 'tablet'; name: string; model: string };
}

/** One row of CiteSeal Cloud's GET /mobile/devices: a device that is a phone or tablet. */
export interface MobileDevice {
  deviceId: string;
  memberId: string;
  kind: 'phone' | 'tablet';
  platform: 'ios' | 'android';
  model: string;
  name: string;
  createdAt: string;
  lastSeenAt: string | null;
}

export interface Settings {
  modelProfiles: ModelProfile[];
  defaultModelProfileId: string | null;
  /**
   * Keep a sealed copy of every document opened. Off by default: a document is held only while it
   * is being read, then deleted, and fetched again from its source (and checked against its
   * recorded fingerprint) the next time it is needed.
   */
  keepCopies?: boolean;
  cloud: CloudAppConfig;
  sync: SyncConfig;
  /** Set once the welcome has been finished or skipped, so it is shown only on a first run. */
  onboarded?: boolean;
  /** Who reviews on this computer: their organization, field and how they use the app. Kept here, not on a team server. */
  reviewer?: ReviewerProfile;
  /** Light, dark, or as the system is set. Unset is as the system is set. */
  theme?: Theme;
  /**
   * What this computer has learned about which models can read pictures, keyed by visionKey().
   * Filled from provider model lists that say so, and from transcriptions that worked or were refused.
   */
  visionModels?: Record<string, boolean>;
  /** What provider model lists have said about how many tokens each model takes, keyed by contextKey(). */
  contextModels?: Record<string, number>;
  /**
   * By project: the model profile that reads what the session's model's provider refuses for its content. Kept on
   * this computer, as model profiles are. Absent: a refused passage is left out and listed as not read.
   */
  backupReaders?: Record<string, string>;
  /** By project: which models it uses on this computer, and how documents are transcribed (see ProjectModels). */
  projectModels?: Record<string, ProjectModels>;
  /** Search by meaning is on: readable documents are turned into vectors on this computer, and searches use them too. */
  meaningSearch?: boolean;
  /**
   * Messages this person sends from their own phone or tablet to a shared session are run here at once, in the
   * background. Unset: on once they have a phone or tablet paired.
   */
  answerFromPhone?: boolean;
}

/**
 * A project's choices of model on this computer, as model profiles are kept on it. The backup reader for refused
 * passages is kept apart, in Settings.backupReaders.
 */
export interface ProjectModels {
  /** The model profile (provider) a new session in the project starts on. Absent: the default under Settings › AI models. */
  model?: string;
  /** Which of that provider's models; absent, the profile's own. */
  modelId?: string;
  /**
   * The model that looks at pictures for a session whose own model cannot: what view_image shows, and the pages a
   * transcript is made from. Absent: such a session cannot look at pictures.
   */
  vision?: string;
  /** Which of that provider's models looks at pictures; absent, the profile's own. */
  visionModelId?: string;
  /** Which of the backup reader's provider's models reads what is refused (the profile is Settings.backupReaders). */
  backupModelId?: string;
  /** What a transcript is made from unless chosen otherwise: the text read by OCR (the default), or page pictures. */
  transcribeFrom?: 'ocr' | 'pictures';
}

// ---------- Cloud storage ----------

export interface CloudEntry {
  /** Opaque provider reference; pass it back unchanged. */
  ref: string;
  kind: 'file' | 'folder';
  name: string;
  /** Display path from the drive root, starting with "/". */
  path: string;
  size?: number;
  modifiedAt?: string;
  /** Provider's identifier for this exact content version (rev, cTag, file_version id). */
  version?: string;
  providerHash?: { algo: string; value: string };
  /** Refs of every ancestor folder, when the provider reports them (Box). */
  ancestorRefs?: string[];
}

export interface CloudPage {
  entries: CloudEntry[];
  nextCursor?: string;
}

export interface Connection {
  id: string;
  provider: SourceProvider;
  /** For a folder on this computer: its full path. */
  localPath?: string;
  /** Account label reported by the provider (usually the email). */
  label: string;
  /** Set when the provider refused to let the app save a derived copy with this sign-in, saying why. Cleared when one is saved. */
  cannotSave?: string;
  /**
   * The app registration the sign-in was made with. A sign-in can only be renewed by the same
   * registration, so this is used even after the one in Settings changes.
   */
  clientId?: string;
  /** Box only: the sign-in service the token step went through, when it was not Box directly. */
  signInVia?: string;
  addedBy: string;
  addedAt: string;
}

export interface Source {
  id: string;
  connectionId: string;
  provider: SourceProvider;
  /** For a folder on this computer: its full path, for display. */
  localPath?: string;
  /** The folder the app keeps files uploaded to this project in. They never leave this computer. */
  uploads?: boolean;
  /**
   * Folder the review is confined to; null means the whole drive (or the whole local folder). In a shared project
   * this is the folder as this computer's own account sees it: a Dropbox shared folder can be kept at a different
   * place in each member's Dropbox, so each computer finds its own from `anchor`.
   */
  root: CloudEntry | null;
  /** Dropbox only: the shared folder this folder is in, so every member's app can find it in their own Dropbox. */
  anchor?: SourceAnchor;
  /** This computer only, never shared: why the account connected here cannot reach the folder. */
  unreachable?: string;
  addedBy: string;
  addedAt: string;
}

/** Where a folder is inside a Dropbox shared folder, the same for every member wherever they keep it. */
export interface SourceAnchor {
  /** The shared folder's id (its namespace), the same in every member's Dropbox. */
  sharedFolderId: string;
  /** The folder's path inside the shared folder: "" for the shared folder itself, else "/Sub/Folder". */
  inside: string;
  /** The folder's path in the Dropbox of whoever anchored it, for records made before it was anchored. */
  seenAt: string;
}

export interface Project {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  createdBy: string;
  memberIds: string[];
  sources: Source[];
  /**
   * Shared projects only. "waiting": no teammate's computer has passed this computer the key yet.
   * "unverified": the key came from a computer that has not been verified here.
   */
  keyState?: 'ok' | 'waiting' | 'unverified';
  /** Who passed this computer the project key. */
  keyFrom?: string;
  /** A project on this computer that was moved into a team workspace: kept read-only as its local record. */
  movedTo?: { server: string; team: string; at: string };
  /** Set while a move is under way, so an interrupted move resumes instead of sending the history twice. */
  moving?: boolean;
}

// ---------- Moving a project from this computer into a team workspace ----------

/** A project from this computer that can be moved into the team workspace now open. */
export interface MovableProject {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  /** Its folders. Those on this computer (provider "local") must be found in cloud storage first. */
  sources: Source[];
  findings: number;
  documents: number;
  sessions: number;
  movedTo?: Project['movedTo'];
}

/** Where the documents of one of a project's folders on this computer are now. */
export interface MoveTarget {
  connectionId: string;
  root: CloudEntry | null;
}

/** How the documents on record were found in the cloud folders chosen. */
export interface MovePlan {
  matched: { evidenceId: string; name: string; from: string; to: string }[];
  /** No file with the same fingerprint was found. `changed` names a file of the same name whose content differs. */
  missing: { evidenceId: string; name: string; from: string; changed?: string }[];
  /** Folders on this computer with no cloud folder chosen yet, by name. */
  unchosen: string[];
}

/**
 * Where the documents of a cloud folder were found in the folder chosen for it now. `same` marks a document
 * already where its record says. `changed` names a file of the same name whose content differs.
 */
export interface RelocatePlan {
  matched: { evidenceId: string; name: string; from: string; to: string; same: boolean }[];
  missing: { evidenceId: string; name: string; from: string; changed?: string }[];
}

// ---------- Labels people and the assistant put on files ----------

/** One file's labels. Keyed by where the file is, so a file can be labeled without being opened. */
export interface FileNote {
  /** "<source id>:<file ref>" */
  key: string;
  projectId: string;
  sourceId: string;
  fileRef: string;
  name: string;
  path: string;
  /**
   * What the document is, as a person would name it: "Reading Procedures, Class of 2018". Taken from
   * the document's own heading where it has one. The file name stays what it is.
   */
  title?: string;
  /** One broad kind, such as "contract", "invoice", "email", "source code". */
  category?: string;
  tags: string[];
  /**
   * When the document was written, as far as can be told: "2024", "2024-03" or "2024-03-14".
   * This is the date on or in the document, not when the file was created or copied.
   */
  authoredAt?: string;
  /** Where that date comes from: "date at the top of the letter", "PDF creation date", and so on. */
  authoredBasis?: string;
  /**
   * The file's size in bytes as its folder reports it, where it does. Filled in when the files are listed;
   * it is not kept with the labels.
   */
  size?: number;
  updatedBy: string;
  updatedAt: string;
}

/** What a person gives to create a workspace on CiteSeal Cloud. */
export interface CloudWorkspaceInput {
  /** The short name in the workspace's address. */
  slug: string;
  teamName: string;
  ownerName: string;
  ownerEmail?: string;
  /** Given out by CiteSeal while the service is open by invitation. */
  accessCode?: string;
}

/** What a person may change about a file's labels. An empty string clears a field. */
export interface FileNotePatch {
  title?: string;
  category?: string;
  tags?: string[];
  authoredAt?: string;
  authoredBasis?: string;
}

/** A stated relationship between two files. */
export interface FileLink {
  id: string;
  projectId: string;
  from: string;
  to: string;
  /** In words: "is a later version of", "is attached to", "replies to", "refers to". */
  relation: string;
  note?: string;
  by: string;
  at: string;
  /**
   * Set on a link that is worked out from mentions, never stored: every place in the written-from file where the
   * other file is mentioned, earliest first. It has no remove button; it goes when the mentions do.
   */
  mentions?: FileMention[];
  /**
   * Set on a link the app worked out between a plain-text file and the file it is a copy of (same name, and words
   * that agree), never stored: how alike their words are, 0 to 1. It has no remove button.
   */
  textCopy?: { alike: number };
}

/** One mention of a file, written in a highlight, a reply, a finding or a note on a captured frame. */
export interface FileMention {
  where: 'highlight' | 'reply' | 'finding' | 'frame';
  /** The highlight, reply, finding or frame grab that holds the text. */
  id: string;
  /** The document the text is on, to open it at the place. */
  evidenceId: string;
  /** The page it is on, where it is on one. */
  page?: number;
  /** For a captured frame, the moment in the video, in seconds. */
  atSeconds?: number;
  by: string;
  at: string;
}

/** A link as the review screen shows it on one of the two files it joins. */
export interface DocumentLink {
  link: FileLink;
  /** Whether the link reads from this file to the other ("this file replies to the other") or the other way. */
  outgoing: boolean;
  /** The file at the other end, or null when it is no longer listed. */
  other: FileNote | null;
}

export interface FileIndex {
  /** Files with labels. */
  files: FileNote[];
  /** Stated links, then those worked out from mentions (see `FileLink.mentions`). */
  links: FileLink[];
  /** Files with no labels that only a mention joins to another, so the map and the table can name them. */
  mentioned: FileNote[];
  /** Every other file found in the project's folders, with no labels yet. Labeling one moves it to `files`. */
  others: FileNote[];
  /** Documents the app made from the project's files, each with the key of the file it came from where that is known. */
  /** basedOn: for a document the assistant wrote, the names of the documents it is based on. */
  derived: { record: EvidenceRecord; parentKey: string | null; parentName: string; basedOn?: string[] }[];
  /**
   * Plain-text files that the app found to be copies of another listed file (same name with .txt, and words that
   * agree): `copy` and `of` are file keys. Both stay listed; the list shows the copy under its original.
   */
  textCopies?: { copy: string; of: string; alike: number }[];
  /** Folders that could not be read from this computer, by name, so their files are missing from `others`. */
  unreachable: string[];
  /** True when a folder held more files than are listed. */
  truncated: boolean;
}

// ---------- Search across a project's documents ----------

export interface SearchHit {
  evidenceId: string;
  name: string;
  path: string;
  unit: 'page' | 'section' | 'frame' | 'sheet' | 'message' | 'slide';
  page: number;
  /** The words around the first match on the page. */
  snippet: string;
  /** The page was read by OCR. */
  ocr?: boolean;
  /** The hit is in a part of a file (an exhibit in a volume): the file it was cut from, and the pages it holds there. */
  partOf?: { evidenceId: string; name: string; from: number; to: number };
}

/** A file a storage provider's own search returned. Nothing of it has been downloaded. */
export interface SearchFileMatch {
  sourceId: string;
  provider: SourceProvider;
  /** Pass to openSourceFile to acquire the file and read it. */
  fileRef: string;
  name: string;
  path: string;
  size?: number;
  modifiedAt?: string;
}

/** One cloud source's answer to a search. The words searched for were sent to this provider. */
export interface ProviderSearch {
  sourceId: string;
  provider: SourceProvider;
  /** The folder the search was limited to. */
  folder: string;
  matches: number;
  /** As many files came back as were asked for, so there may be more. */
  capped?: boolean;
  /** Why this source could not be searched. */
  error?: string;
}

export interface SearchResult {
  query: string;
  /** What was looked for after reading the query: every one of these is on each matching page. */
  terms: string[];
  /** How many pages match in all; `hits` holds the best of them. */
  totalPages: number;
  documents: { evidenceId: string; name: string; path: string; pages: number }[];
  hits: SearchHit[];
  /** Folders on this computer only: what the pages above were found in. */
  searched: { documents: number; pages: number; notSearchable: number };
  /** Files in cloud storage that the provider's own search matched. Not downloaded, so no page or snippet. */
  files: SearchFileMatch[];
  providers: ProviderSearch[];
  /**
   * Pages near in meaning to the query, found by search by meaning, best first, without the pages in `hits`: the
   * words searched for need not be on them. Each with how near (0 to 1). Absent when search by meaning is off.
   */
  meaning?: (SearchHit & { score: number })[];
  /** How far search by meaning has got: documents with vectors, of how many. Absent when it is off. */
  meaningCoverage?: { documents: number; total: number; working: boolean };
}

/** Search by meaning on this computer, for Settings. */
export interface MeaningSearchState {
  /** This session can run the search model. */
  available: boolean;
  /** Turned on here. */
  on: boolean;
  /** The search model is on this computer. */
  modelReady: boolean;
  model: string;
  /** The model's download, in bytes. */
  bytes: number;
  /** Documents made searchable by meaning, of how many, in every project; the passages they make. */
  documents: number;
  total: number;
  passages: number;
  /** Working through documents now. */
  working: boolean;
}

export interface SearchIndexStatus {
  files: number;
  searchable: number;
  pages: number;
  skipped: number;
  builtAt: string | null;
  bytes: number;
}

// ---------- Highlights and comments ----------

export const HIGHLIGHT_COLORS = ['yellow', 'green', 'blue', 'pink', 'orange', 'purple', 'teal'] as const;
export type HighlightColor = (typeof HIGHLIGHT_COLORS)[number];

/**
 * A highlighted passage, with an optional comment. It is anchored by the page and the exact words,
 * not by coordinates, so it holds for any rendering of the same document.
 */
/** A box on a page, as fractions of its width and height from the top left. */
export interface PageRegion {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** The kinds of value the cross-file checks look for in more than one file. */
export type IdentifierKind = 'reference' | 'iban' | 'amount' | 'email';

/** What the project's cross-file checks found: leads to read, worked out without a model. */
export interface TriageReport {
  checkedAt: string;
  /** Member who ran the check from the Automated checks tab; the one teammates see in a shared project. */
  checkedBy?: string;
  documents: number;
  skipped: { evidenceId: string; name: string; reason: string }[];
  /** The same bytes under more than one name or path. */
  exactCopies: { sha256: string; files: { evidenceId: string; name: string; path: string }[] }[];
  /** Different files holding the same words, such as a PDF and the Word file it was made from. */
  sameText: { files: { evidenceId: string; name: string; path: string }[] }[];
  /** Files that share most of their wording: drafts, versions, redlines. Oldest first where dates are known. */
  versions: { files: { evidenceId: string; name: string; path: string; date?: string; similarity: number }[] }[];
  /** A value that appears in more than one file. */
  shared: {
    kind: IdentifierKind;
    label?: string;
    value: string;
    files: { evidenceId: string; name: string; page: number; context: string }[];
  }[];
  /** Points about single files, and about versions that disagree with one another. */
  flags: { evidenceId: string; name: string; notes: string[] }[];
  /**
   * The reading of the project's folders that came before the comparison, when the check downloaded them: how many
   * files were found, read now, already read at that version, and which could not be read and why.
   */
  fetched?: {
    files: number;
    read: number;
    unchanged: number;
    failed: { name: string; path: string; reason: string }[];
    unreachable: string[];
    truncated: boolean;
  };
}

/** A highlight as listed across a project. */
export type HighlightEntry = Annotation & {
  fileName: string;
  unit: 'page' | 'section' | 'frame' | 'sheet' | 'message' | 'slide';
  /** Replies in the highlight's thread, not counting deleted ones. */
  replies: number;
};

/** What a thread of replies hangs from: a highlight, or a frame captured from a video. */
export interface ThreadTarget {
  kind: 'annotation' | 'frame';
  id: string;
}

/** Marked when a thread's question is settled. Changed only by resolving or reopening, never by editing the mark. */
export interface Resolution {
  by: string;
  at: string;
}

/**
 * One reply in the thread under a highlight or captured frame. The highlight's or frame's own comment opens the
 * thread; each reply is a record of its own, so replies written at once on two computers both stand.
 */
export interface ThreadReply {
  id: string;
  projectId: string;
  target: ThreadTarget;
  body: string;
  /** A member id, or "agent:<member id>" when the assistant wrote it. Only its writer can change it. */
  by: string;
  at: string;
  editedAt?: string;
  /** A deleted reply stays in its place as "deleted"; what it said stays in the audit log. */
  deletedAt?: string;
}

export interface Annotation {
  id: string;
  projectId: string;
  /** The document that was marked: an original PDF, or a frozen copy. */
  evidenceId: string;
  sha256: string;
  page: number;
  /** The highlighted words exactly as they appear on the page. Empty for an area or a point. */
  quote: string;
  /**
   * An area of the page instead of words, for scans and pictures: its box as fractions of the page's
   * width and height, from the top left.
   */
  region?: PageRegion;
  /**
   * A numbered point on the page instead of words or an area: where it is, as fractions of the page's
   * width and height. Its number is given when it is placed and kept, so "point 3" always means the same place.
   */
  point?: { x: number; y: number; n: number };
  color: HighlightColor;
  comment: string;
  /**
   * When the marked document is a copy made from another one: the original, and where the same
   * words are in it. A comment on a frozen copy is a comment on the document it was made from.
   */
  origin?: {
    evidenceId: string;
    name: string;
    unit?: 'page' | 'section' | 'frame' | 'sheet' | 'message' | 'slide';
    page?: number;
  };
  /**
   * Computed when a document's highlights are listed: set on one made on a part of that document, whose `page` is
   * then the page of this document (page 1 of a part that starts on page 3 is page 3 here). Says which part it was
   * marked on and the page there. Never stored.
   */
  markedOn?: { evidenceId: string; name: string; page: number };
  /** A member id, or "agent:<member id>" when the assistant made it. */
  by: string;
  at: string;
  updatedAt?: string;
  /** Set when the thread under it is resolved. */
  resolved?: Resolution;
  /** Words a person gave it to sort highlights by ("motive", "timeline"), as typed, each once. */
  tags?: string[];
}

// ---------- Passages linked to each other ----------

/**
 * Two highlighted passages a person said belong together: a statement and the record that contradicts it, a clause and
 * the email that relies on it. Each end is a highlight, so each passage is already checked against its page.
 */
export interface PassageLink {
  id: string;
  projectId: string;
  /** The highlights at its two ends. */
  from: string;
  to: string;
  /** Why they are linked, in a few words. */
  note?: string;
  by: string;
  at: string;
}

/** One end of a passage link, as the screens show it: the highlight, and the document it is on. */
export interface PassageEnd {
  annotationId: string;
  evidenceId: string;
  fileName: string;
  unit: 'page' | 'section' | 'frame' | 'sheet' | 'message' | 'slide';
  page: number;
  /** The highlighted words; empty for an area or a point. */
  quote: string;
  color: HighlightColor;
  region?: boolean;
  point?: number;
}

/** A passage link with both its ends. */
export interface PassageLinkView extends PassageLink {
  ends: [PassageEnd, PassageEnd];
}

// ---------- The board: highlights and notes laid out by hand ----------

/** Where a card sits on a board, in the board's own units (pixels at full size), from its top left. */
export interface BoardPlace {
  x: number;
  y: number;
  /** Its width; left out, the usual width. */
  w?: number;
}

/** A card on a board: a highlight brought onto it, a note written on it, or a box that groups cards under a heading. */
export type BoardItem =
  | ({ id: string; kind: 'excerpt'; annotationId: string } & BoardPlace)
  | ({ id: string; kind: 'note'; text: string; color?: HighlightColor } & BoardPlace)
  | ({ id: string; kind: 'group'; title: string; h: number } & BoardPlace);

/**
 * A board of a project: highlights from its documents and notes written beside them, laid out by hand and grouped, with
 * the links between the passages drawn across it. A project has as many boards as people make.
 */
export interface Board {
  id: string;
  projectId: string;
  name: string;
  items: BoardItem[];
  by: string;
  at: string;
  updatedAt?: string;
  updatedBy?: string;
}

// ---------- Frames captured from a video ----------

/** A note placed on a captured frame. `x` and `y` say where, as fractions of the picture's width and height. */
export interface FrameNote {
  id: string;
  x: number;
  y: number;
  text: string;
  /** The color of its point on the picture. Yellow when none was chosen. */
  color?: HighlightColor;
}

/**
 * A still picture a person captured from a video while reviewing it, with what they wrote about it.
 * The picture itself is a document of its own, derived from the video, with its own fingerprint.
 */
export interface FrameGrab {
  id: string;
  projectId: string;
  /** The video, and its fingerprint when the frame was captured. */
  evidenceId: string;
  sha256: string;
  /** The picture. */
  frameEvidenceId: string;
  /** Where in the video, in seconds from its start. */
  atSeconds: number;
  comment: string;
  notes: FrameNote[];
  by: string;
  at: string;
  updatedAt?: string;
  /** Set when the thread under it is resolved. */
  resolved?: Resolution;
}

/** An email, a mailbox, or an email thread printed to PDF, as the document screen shows it. */
/** Which stretch of a long mailbox a `ViewedDocument` carries, and what its bar says of the whole mailbox. */
export interface MailboxStretch {
  /** The first message of the stretch sent, from 0. */
  from: number;
  /** In the whole mailbox: the messages found (those it holds and those they quote or forward). */
  messages: number;
  /** How many of those are rebuilt from what another quotes or forwards. */
  rebuilt: number;
  /** The first few people who wrote in it, by name, and how many wrote in it in all. */
  people: string[];
  peopleCount: number;
  /** Its attachments, not counting pictures shown in a body. */
  attachments: number;
}

export interface EmailView {
  /** The messages found in the text, each where it is in it (see shared/thread.ts). */
  thread: ThreadMessage[];
  /**
   * The attachments of each message the file holds (one for an .eml or .msg; one a message for a mailbox, `message`
   * counting from 0). `part` names it to openEmailAttachment; `evidenceId` is set once it has been unpacked.
   */
  attachments: {
    message: number;
    part: string;
    name: string;
    size: number;
    contentType: string;
    /** A picture shown in the body rather than attached. */
    inline?: boolean;
    /** An Outlook item attached whole, which cannot be unpacked. */
    item?: boolean;
    evidenceId?: string;
  }[];
  /** A PDF's pages as text, which its thread is found in and shown from. */
  pages?: string[];
}

/**
 * A WhatsApp chat export, as the document screen shows it. The screen reads each section's messages itself, from the
 * stored text, in the date order and line form decided here for the whole file (see shared/whatsapp.ts).
 */
export interface ChatView {
  /** What the chat is called: who it is with, from the file's or the archive's name, or else who wrote in it. */
  title: string;
  order: 'day-first' | 'month-first' | 'year-first' | 'unknown';
  /** Why the order is what it is, or that it could not be told. */
  orderNote: string;
  shape: string;
  messages: number;
  /** Everyone who sent a message, in the order they first did. */
  participants: string[];
  /** The first and last messages' dates, as YYYY-MM-DDTHH:MM when the order is known, otherwise as written. */
  first?: string;
  last?: string;
  /**
   * The files the chat names that the project has: a file of the same ZIP archive as the chat (`evidenceId`), or a
   * file of that name in the chat's folder (`evidenceId` once opened, or where to open it from). A file the chat
   * names that is not here is not listed.
   */
  attachments: { name: string; evidenceId?: string; file?: { sourceId: string; fileRef: string } }[];
}

/**
 * What a document's reading says about it, for its panel. They are known only once its text has been read, so a
 * document opened before then has none, and `documentHints` gives them when the reading is done.
 */
export interface DocumentHints {
  /** Set when text recognition read at least one page of this document: it can be saved as a searchable PDF. */
  ocrRead?: boolean;
  /** The pages text recognition read with little confidence (under `LOW_OCR_CONFIDENCE`), by number; absent when there are none. */
  unsurePages?: number[];
  /** The pages of a document read by text recognition that have tables, and how many each has, by page number; absent when there are none. */
  tablePages?: Record<number, number>;
  /** The pages that have tables a person dismissed as not tables, and how many each has, by page number; absent when there are none. */
  dismissedTablePages?: Record<number, number>;
  /**
   * Pages with a picture that text recognition has not read, by number; absent when there are none. Only a reading
   * kept from an earlier version of the app, which read at most 300 pages of a document, has any.
   */
  unreadPages?: number[];
  /**
   * How many documents the app thinks this file holds, when its text has been read, it is an original PDF and the
   * pages carry real evidence (exhibit stamps, repeated pages): the screen offers to look at them. From the text
   * already kept and, with no bookmarks, cheap: opening the document does not read it or parse the PDF again.
   */
  holdsDocuments?: number;
}

/** What the document viewer needs to show one document. */
export interface ViewedDocument extends DocumentHints {
  record: EvidenceRecord;
  /** "pdf" can be shown and marked up; "text" is shown as its stored sections and marked up by section; "video" is played, and frames captured from it; "image" is shown; "other" cannot be shown. */
  kind: 'pdf' | 'text' | 'video' | 'image' | 'other';
  /** Where the player reads the video from, for this viewing only. */
  media?: string;
  /** Shown above the document when what is shown is not quite what was asked for, saying why. */
  notice?: string;
  /**
   * The document was saved with a password to open, so nothing in it can be read until `unlockDocument` is given
   * the password; the document screen asks for it. Kind is then "other".
   */
  passwordRequired?: true;
  /** The picture, as a data address, when kind is "image". */
  image?: string;
  /** Frames captured from this video; for a captured frame's own page, the one capture it is. Each with its picture's SHA-256. */
  grabs: (FrameGrab & { frameSha256?: string })[];
  /** The replies under this document's highlights and frames, oldest first. */
  replies: ThreadReply[];
  /** Base64 of the PDF, when kind is "pdf". */
  pdf?: string;
  /**
   * When kind is "text": the document's text as the app stores and checks it, one string per section.
   * Highlights and quotes are anchored to a section number and the words in it.
   */
  sections?: string[];
  /** What each of `sections` is: a "section" the app split the text into, or a "page" or "frame" it was read from. */
  unit?: 'page' | 'section' | 'frame' | 'sheet' | 'message' | 'slide';
  /** An email or mailbox, or a PDF that holds an email thread: its messages and attachments. */
  email?: EmailView;
  /**
   * Set for a mailbox of more messages than are shown at once (`MAILBOX_WINDOW`): only one stretch of it is sent.
   * `sections` then has a place for every message but text only for those of the stretch, and `email` holds the
   * stretch's messages and attachments; the rest are asked for as the reader moves on (`viewDocument`'s
   * `messagesFrom`).
   */
  mailbox?: MailboxStretch;
  /** A WhatsApp chat export: who wrote in it, when, and the files it names that the project has. */
  chat?: ChatView;
  /**
   * Set when this document is a part of another file (an exhibit cut from a volume): the file, and the pages of it
   * this holds. Page n here is page `from + n - 1` there.
   */
  partOf?: { evidenceId: string; name: string; from: number; to: number };
  /**
   * How many documents the app thinks this file holds, when its text has been read, it is an original PDF and the
   * pages carry real evidence (exhibit stamps, repeated pages): the screen offers to look at them. From the text
   * already kept and, with no bookmarks, cheap: opening the document does not read it or parse the PDF again.
   */
  holdsDocuments?: number;
  /** The frozen copy already made from this document, if there is one. */
  frozenId?: string;
  /** The plain-text version the recognizer in use now made of this document, if there is one: shown beside it on request. */
  textVersionId?: string;
  /** The newest speech transcript made of this recording or video, if there is one: shown beside the player. */
  speechId?: string;
  annotations: Annotation[];
  /** Passages findings quote from this document, shown alongside the highlights. */
  citations: { findingId: string; title: string; status: FindingStatus; page: number; quote: string; cells?: string }[];
  /** Findings and notes written about this document as a whole. */
  about: { findingId: string; title: string; status: FindingStatus }[];
  /** Facts in the chronology that quote this document, earliest first, one entry per passage quoted. */
  facts: (Pick<Fact, 'date' | 'until' | 'approximate' | 'statement' | 'status'> & {
    factId: string;
    page: number;
    quote: string;
  })[];
  /** The labels on the file this document came from, if it has any yet. */
  note: FileNote | null;
  /** The key of the file this document came from, as the file list names it. */
  fileKey: string;
  /** The links recorded between that file and others, oldest first. */
  links: DocumentLink[];
}

// ---------- Parts of a file ----------

/** One document the detector thinks is inside a PDF, for a person to confirm or correct. */
export interface DocumentPartProposal {
  /** First page, from 1. */
  from: number;
  /** Last page, inclusive. */
  to: number;
  /** "State's Exhibit 302", "Cover", a bookmark's title, "Pages 6–160". A person can change it before it is split. */
  title: string;
  /** Plain sentences saying why it is proposed. */
  reasons: string[];
  /** 0 to 1. 0.75 and over rests on a stamp, a bookmark or repeated pages; under 0.5 is little more than a guess. */
  confidence: number;
  /** About the first 120 characters of the first page's text, without header, footer and stamp lines. */
  firstWords: string;
  /**
   * True for pages that carry nothing but the running line of the file ("Excluded from Public Access ..."): withheld
   * or blank pages, not a document. They are listed so that every page is accounted for.
   */
  placeholder?: true;
  /** The part already made from exactly these pages, if there is one. */
  splitAs?: { evidenceId: string; name: string };
}

/** What the detector found in a PDF. */
export interface DocumentPartsFound {
  evidenceId: string;
  name: string;
  /** How many pages the file has. */
  pages: number;
  /** In page order, covering every page except the page CiteSeal appends to exports; empty when there is nothing to go on. */
  parts: DocumentPartProposal[];
  /** Whether the PDF has bookmarks (outline entries) the proposal used. */
  bookmarks: boolean;
  /** Why no proposal was made (the file is not a PDF, is encrypted, cannot be read), when that is so. */
  unavailable?: string;
  /**
   * The files attached inside the PDF (embedded files, as a PDF portfolio or an attached spreadsheet holds them), by
   * name and size in bytes, in the order the PDF lists them. They are only listed: none is unpacked as a document.
   * Empty when there are none, or when the PDF could not be looked at.
   */
  attachments: { name: string; size: number }[];
}

/** A part a person (or the screen) asks to be made. */
export interface PartToSplit {
  from: number;
  to: number;
  title: string;
  /** Who drew these boundaries; defaults to "person". The screen says "detector" when the person took the proposal as it stood. */
  proposedBy?: PartProposer;
  /** Set when the title is what a model read off the first page and a person accepted: the model, as "Profile · model". Written to the audit log with the split. */
  titleReadBy?: string;
}

/** What a model read off the picture of one page as its exhibit label. */
export interface PageLabel {
  page: number;
  /** The label exactly as the model read it ("State's Exhibit 302"); empty when it saw none or was not sure. */
  label: string;
  /** Why the page was not read, in a sentence; absent when it was. */
  failed?: string;
}

/** The answer to having a model read the exhibit labels on some pages of a file. */
export interface PageLabelsRead {
  labels: PageLabel[];
  /** The model, as "Profile · model", for the audit entry of a split that uses what it read. */
  by: string;
  /** Stopped by the person before every page was read. */
  canceled: boolean;
}

// ---------- Evidence ----------

/** One model endpoint that received a document's content. */
export interface Disclosure {
  profile: string;
  endpoint: string;
  access: 'private' | 'public' | 'unknown';
  /** Model calls that included the document's text or details. */
  calls: number;
  /** A picture of it (the image, a scanned page, a video frame) was sent as well. */
  picture: boolean;
  lastAt: string;
}

/** Who drew the boundaries of a part of a file: the detector, a person, or the assistant (which a person confirmed). */
export type PartProposer = 'detector' | 'person' | 'assistant';

export interface EvidenceRecord {
  id: string;
  projectId: string;
  sourceId: string;
  provider: SourceProvider;
  fileRef: string;
  /**
   * The SHA-256 its text version would have, for the latest reading of it by text recognition on any computer. A text
   * version that differs (made by an earlier reading, before it was read again) is not taken for its reading.
   */
  readingSha256?: string;
  /**
   * On a text version: the file of where each word sits on its scanned pages, and the tables found on them, kept with
   * it (beside it in the app's folder of the project's cloud folder) so the document opens from its text version with
   * its words selectable and its tables known, without being read again. Its SHA-256 and size, to check it by.
   */
  positions?: { sha256: string; size: number };
  name: string;
  path: string;
  /**
   * The file's path inside its project folder ("/Sub/a.pdf"), the same for every member. A teammate whose Dropbox
   * keeps the shared folder elsewhere, or knows the file by another id, finds it by this.
   */
  inFolder?: string;
  version: string | null;
  size: number;
  sha256: string;
  providerHash: { algo: string; value: string } | null;
  /** true = recomputed and matched; false is never stored (acquisition fails); null = provider gave no hash we can recompute. */
  providerHashVerified: boolean | null;
  modifiedAt: string | null;
  acquiredAt: string;
  acquiredBy: string;
  /** Shared workspaces only: whether this computer holds the stored copy. */
  onThisDevice?: boolean;
  /** Computed: a sealed copy of the document is kept on this computer. */
  kept?: boolean;
  /** Shared workspaces only: another acquisition of the same file version produced a different hash. */
  hashConflict?: boolean;
  /**
   * Set on a document the app made from another one, such as the plain-text version of a file read
   * by OCR. Opening a derived document also counts as opening the one it came from.
   */
  derivedFrom?: {
    evidenceId: string;
    sha256: string;
    /**
     * "ocr-text": the text OCR read from it. "frozen-pdf": a PDF made from its text, fixed so it can be marked up.
     * "model-transcript": Markdown a model wrote from its page pictures, keeping the layout; `engine` names the model.
     * "speech-transcript": the speech in a recording or a video, written out with its times by a recognizer on this computer; `engine` names it.
     * "video-frame": one still picture a person captured from a video; `atSeconds` says where.
     * "assistant-document": a Markdown document the assistant wrote in a session (a timeline, a table, a memo);
     * `engine` names the model, `chatId` the session, `basedOn` every document it names as its sources.
     * It has no single original, so `evidenceId` and `sha256` are empty: it is a document of its own.
     * "picture-copy": a PNG of the main picture of a HEIC photograph, which the screen and the models cannot read;
     * `engine` names the decoder. The HEIC is the original; its text is read from this copy.
     * "email-attachment": a file attached to an email (or to a message in a mailbox), unpacked byte for byte;
     * `part` says which ("0.2": the first message's third attachment), `engine` the reader that unpacked it.
     * "split-pdf": some pages of a PDF made into a document of their own (an exhibit in a volume of exhibits), each
     * page copied as it is; `pages` says which (first and last, from 1, inclusive), `part` the same as "3-5", and
     * `proposedBy` who drew the boundaries. It is made again exactly from the original when its copy is not at hand,
     * and its text, words and tables are the original's for those pages, not read a second time.
     * "ocr-pdf": a copy of a scanned PDF with the words OCR read laid over its pages as a hidden text layer, so any
     * PDF reader can search and copy its text; `engine` names the recognizer whose reading it carries. Made from
     * the words kept beside the original, and made again exactly from them when its copy is not at hand.
     * "archive-entry": a file inside a ZIP archive, unpacked byte for byte when the archive was read; `part` is the
     * entry's path inside the archive as the archive gives it, `engine` the reader that unpacked it. It is a document of
     * its own (searched, listed, labeled and a review table's row apart from its archive), its name is that path made
     * safe, and it is taken from the archive again when its copy is not at hand, never saved beside the originals.
     */
    method:
      | 'ocr-text'
      | 'ocr-pdf'
      | 'frozen-pdf'
      | 'model-transcript'
      | 'speech-transcript'
      | 'video-frame'
      | 'assistant-document'
      | 'picture-copy'
      | 'email-attachment'
      | 'split-pdf'
      | 'archive-entry';
    engine: string;
    part?: string;
    /** "split-pdf": the first and last page of the original it holds, from 1, inclusive. */
    pages?: [number, number];
    /** "split-pdf": who drew the part's boundaries: the detector, a person correcting its proposal, or the assistant. */
    proposedBy?: PartProposer;
    atSeconds?: number;
    chatId?: string;
    basedOn?: string[];
  };
  /** Set when the document was found somewhere else by its fingerprint (a project moved to a team, or a folder pointed at its new place): where it was on record before. */
  relocatedFrom?: { provider: SourceProvider; fileRef: string; path: string; version: string | null };
  /** A document the assistant saved from a folder on this computer: the new file it was written to there. */
  savedTo?: string;
  /** Set when the project was moved and this document was not found in cloud storage. Its record moved; the file did not. */
  leftBehind?: boolean;
  /** Computed: highlights and comments on this document, counting those made on copies derived from it. */
  annotations?: number;
  /** Computed from the audit log on this computer: how often the document was opened, directly or through a derived document. */
  opened?: { count: number; lastAt: string; lastBy: string; lastModel?: string };
  /** Computed from the audit log on this computer: which model endpoints this document's content was sent to. */
  sentTo?: Disclosure[];
}

export interface Citation {
  evidenceId: string;
  page: number;
  quote: string;
  fileName: string;
  filePath: string;
  sha256: string;
  version: string | null;
  unit: 'page' | 'section' | 'frame' | 'sheet' | 'message' | 'slide';
  /** Videos: the moment, in seconds, of the frame the quote was read from. */
  atSeconds?: number;
  /** Workbooks: the cells the quoted words are in, found by the check ("Ledger!C14", "'Bank 2023'!B3:D3"). */
  cells?: string;
  /** The quoted text was read from an image by OCR, so characters may have been misread. */
  ocr?: boolean;
}

export type Severity = 'info' | 'low' | 'medium' | 'high';
export type FindingStatus = 'proposed' | 'confirmed' | 'rejected';

export interface Finding {
  id: string;
  projectId: string;
  chatId: string;
  title: string;
  summary: string;
  severity: Severity;
  citations: Citation[];
  status: FindingStatus;
  createdAt: string;
  /** Model profile + model that proposed it. */
  proposedBy: string;
  /** The member who wrote it, when a person and not the model did. Without citations it is a note. */
  author?: string;
  /** The document it is about as a whole, when a person wrote it from that document's screen. No words of it are quoted by this. */
  about?: { evidenceId: string; fileName: string; filePath: string; sha256: string };
  reviewedBy: string | null;
  reviewedAt: string | null;
  /** The latest second check of it: a model's reading of whether the quotations support it. */
  secondCheck?: ClaimCheck;
  /** Who last changed its title, summary or severity, and when. */
  edited?: { by: string; at: string };
}

/**
 * A model's answer to whether a finding's quotations, read in their context, support what it says, and the strongest
 * reading against it. A proposal for a person to weigh, not a verification: the quotations themselves are checked
 * word for word apart from this.
 */
export interface ClaimCheck {
  verdict: 'supports' | 'partly' | 'does-not-support' | 'contradicts';
  reasons: string;
  /** The strongest reading against the finding. */
  against: string;
  /** The model connection and the model that answered, and whether it is private or public. */
  profile: string;
  model: string;
  access: 'private' | 'public' | 'unknown';
  /** Who asked for it, and when. */
  by: string;
  at: string;
  /** The finding's words when it was checked: a check of earlier words is shown as such. */
  of: { title: string; summary: string };
}

/** A finding or note a person writes themselves. Each quote is checked against the document like the model's. */
export interface FindingInput {
  title: string;
  summary: string;
  severity: Severity;
  citations: { evidenceId: string; page: number; quote: string }[];
  /** The document this is about as a whole. */
  aboutEvidenceId?: string;
}

/**
 * One dated event in the project's chronology. Its date is as precise as the documents give it: a year
 * ("2019"), a month ("2019-03"), a day ("2019-03-04"), or a day with a time ("2019-03-04T14:30"). Each
 * quotation is checked against the document word for word, like a finding's. The assistant's start as
 * proposed; a person confirms or rejects them.
 */
export interface Fact {
  id: string;
  projectId: string;
  /** The session the assistant recorded it in; empty for one a person wrote. */
  chatId: string;
  date: string;
  /** The end of a period, in the same form, for an event that ran over one. */
  until?: string;
  /** The documents give the date only roughly ("about", "early March"). */
  approximate?: boolean;
  /** What happened, in a sentence or two. */
  statement: string;
  /** The people involved, by the names the documents use. */
  people: string[];
  /** Short labels for the questions in the case it bears on. */
  issues: string[];
  citations: Citation[];
  status: FindingStatus;
  createdAt: string;
  /** Model profile + model that proposed it, or the name of the person who wrote it. */
  proposedBy: string;
  /** The member who wrote it, when a person and not the model did. Without citations nothing backs it but their word. */
  author?: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  /** The last time a person changed it after it was recorded. */
  edited?: { by: string; at: string };
  /** The last time the assistant corrected it while it was still proposed, and why. */
  amended?: AssistantChange;
  /** The assistant set it aside itself, and why: it is rejected with no person's name on the decision. */
  withdrawn?: AssistantChange;
}

/** A correction the AI assistant made to an entry it proposed, before any person decided on it. */
export interface AssistantChange {
  /** The model connection and model that made it. */
  by: string;
  at: string;
  /** What was wrong, in the assistant's words. */
  reason: string;
}

/** A document the project's documents refer to that it does not hold, with where each mentions it. */
export interface MissingDocument {
  /** As referred to: a file name ("Invoice 114.pdf"), or a label ("Exhibit 12", "Annex B"). */
  reference: string;
  kind: 'file' | 'label';
  mentions: { evidenceId: string; name: string; unit: string; page: number; snippet: string }[];
}

/** A fact a person adds. Each quote is checked against the document like the assistant's. */
export interface FactInput {
  date: string;
  until?: string;
  approximate?: boolean;
  statement: string;
  people: string[];
  issues: string[];
  citations: { evidenceId: string; page: number; quote: string }[];
}

/** What a person may change in a fact already recorded. Its quotations stay as they were checked. */
export type FactPatch = Partial<Pick<FactInput, 'date' | 'until' | 'approximate' | 'statement' | 'people' | 'issues'>>;

/**
 * Someone in the documents: a person or an organization, with the name the documents use, the other names that
 * refer to them, and what the documents say they are. Each quotation is checked word for word like a finding's. The
 * chronology's facts name people by any of these names, so the names of one entry are kept apart from every other's.
 */
export interface Person {
  id: string;
  projectId: string;
  /** The session the assistant recorded it in; empty for one a person wrote. */
  chatId: string;
  /** The name the documents use most: "Ana Diaz", "Northwind Logistics Ltd". */
  name: string;
  kind: 'person' | 'organization';
  /** What the documents say they are: "Chief Executive, Acme Corp". */
  role?: string;
  /** Other names the documents use for them: "Ms. Diaz", "A. Diaz", an email address. */
  aliases: string[];
  /** A reviewer's own note about them. */
  note?: string;
  citations: Citation[];
  status: FindingStatus;
  createdAt: string;
  /** Model profile + model that proposed it, or the name of the person who wrote it. */
  proposedBy: string;
  author?: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  edited?: { by: string; at: string };
  amended?: AssistantChange;
  withdrawn?: AssistantChange;
}

/** Someone who sent or received email in the project's documents: by address, or by name where none is given. */
export interface MailParty {
  key: string;
  label: string;
  address?: string;
  /** The who's-who entry they are, matched by name or address. */
  personId?: string;
  personName?: string;
}

/** One email message, however many places it was found in. */
export interface MailMessage {
  key: string;
  /** Party keys. */
  from: string | null;
  to: string[];
  cc: string[];
  /** As written, and as "2023-03-14T09:30" when it can be read. */
  dateText?: string;
  date?: string;
  subject: string;
  conversation: string;
  /**
   * Where it was found, the first the best: "file" from an email file's own headers, "quoted" or "forwarded" as
   * another email quotes it, "printed" in a PDF of a thread, "chat" in a WhatsApp chat export.
   */
  copies: {
    evidenceId: string;
    name: string;
    page: number;
    unit: string;
    how: 'file' | 'quoted' | 'forwarded' | 'printed' | 'chat';
  }[];
}

/** Who wrote to whom, from the emails the project has read. */
export interface Communications {
  messages: MailMessage[];
  parties: MailParty[];
  /** Each sender to each recipient, the busiest first. */
  links: {
    from: string;
    to: string;
    messages: string[];
    direct: number;
    copied: number;
    first?: string;
    last?: string;
  }[];
  /** Messages grouped by subject, the latest first. */
  conversations: {
    id: string;
    subject: string;
    messages: string[];
    parties: string[];
    first?: string;
    last?: string;
  }[];
  /** How many documents the messages were found in. */
  documents: number;
}

/** Someone a reviewer adds. Quotations are optional; each one given is checked against the document. */
export interface PersonInput {
  name: string;
  kind: Person['kind'];
  role?: string;
  aliases: string[];
  note?: string;
  citations: { evidenceId: string; page: number; quote: string }[];
}

/** What a reviewer may change in someone already listed. The quotations stay as they were checked. */
export type PersonPatch = Partial<Pick<PersonInput, 'name' | 'kind' | 'role' | 'aliases' | 'note'>>;

// ---------- Review tables ----------

/** The form an answer takes: words, Yes or No, a date as the chronology writes one, or a number. */
export type ReviewAnswerKind = 'text' | 'yes-no' | 'date' | 'number';

/** One question asked of every document in a review table. */
export interface ReviewColumn {
  id: string;
  /** The column's heading: "Term", "Governing law". */
  label: string;
  /** The question as the assistant is asked it: "When does the agreement end?" */
  question: string;
  kind: ReviewAnswerKind;
}

/**
 * A grid with documents as rows and questions as columns. Each cell is an answer from that one document,
 * with a quotation checked word for word like a finding's; a person marks each cell confirmed or rejected.
 */
export interface ReviewTable {
  id: string;
  projectId: string;
  name: string;
  columns: ReviewColumn[];
  /** The files asked about, in the order they are shown. A file need not have been opened to be a row. */
  rows: ReviewRow[];
  /** Who each row is given to, by its key: a member's id. A row given to nobody is not here. */
  assignments?: Record<string, string>;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
}

/**
 * A file in one of the project's folders, as a row of a review table. It is named by its folder and its place there,
 * like a file's labels, so it can be a row before anyone opens it; the assistant opens it when it answers.
 */
export interface ReviewRow {
  /** "<source id>:<file ref>", as file labels name a file. */
  key: string;
  sourceId: string;
  fileRef: string;
  name: string;
  path: string;
}

/** A column a person sets up. Without an id it is a new column. */
export interface ReviewColumnInput {
  id?: string;
  label: string;
  question: string;
  kind: ReviewAnswerKind;
}

export interface ReviewTableInput {
  name: string;
  columns: ReviewColumnInput[];
  /** The files to ask about, by their keys ("<source id>:<file ref>"). */
  rows: string[];
}

/** What a person may change in a table: its name, its questions, and which documents are its rows. */
export type ReviewTablePatch = Partial<ReviewTableInput>;

/**
 * The answer one document gives to one question of a table. There is one cell for each document and question;
 * answering again replaces it, and the audit log keeps what it said before.
 */
export interface ReviewCell {
  id: string;
  projectId: string;
  tableId: string;
  columnId: string;
  /** The row's file, by its key. */
  rowKey: string;
  /** The document the answer was read from: the row's file as opened, or a text the app made from it (OCR). */
  evidenceId: string;
  /** The question and form it answers. When the column has changed since, the cell answers an earlier question. */
  question: string;
  kind: ReviewAnswerKind;
  /** The answer as kept: "Yes" or "No", a date such as 2019-03, a number as written, or words. Empty when not stated. */
  answer: string;
  /** The document does not answer the question. Such a cell may have no quotation. */
  notStated?: boolean;
  citations: Citation[];
  status: FindingStatus;
  /** The session the assistant answered it in; empty for one a person wrote. */
  chatId: string;
  createdAt: string;
  /** Model profile + model that answered it, or the name of the person who did. */
  proposedBy: string;
  author?: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  edited?: { by: string; at: string };
}

/** A person's own answer for a cell. Each quote must be from the row's document and is checked like the assistant's. */
export interface ReviewCellInput {
  answer: string;
  notStated?: boolean;
  /** Quotations to add. The cell's quotations already checked are kept unless `dropQuotes` is set. */
  citations: { page: number; quote: string }[];
  dropQuotes?: boolean;
}

export interface AuditEntry {
  seq: number;
  ts: string;
  /** Member id, or "agent" for actions the model initiated. */
  actor: string;
  projectId: string | null;
  action: string;
  detail: Record<string, unknown>;
  prevHash: string;
  /**
   * The entry's place in its project's own chain: the number of the project's entries up to and including it, and the
   * hash of the project's entry before it (the genesis for its first). So a project's entries verify on their own,
   * whatever is in the rest of the workspace's log. On entries written since 2026-12-03; none on entries without a
   * project.
   */
  projectSeq?: number;
  projectPrevHash?: string;
  hash: string;
}

export interface AuditVerification {
  ok: boolean;
  count: number;
  /** What was checked: one project's own chain, or the whole workspace's log. */
  scope?: 'project' | 'workspace';
  /**
   * For a project: how many of its entries were written before projects had chains of their own. Each is checked
   * against its own hash and counted, so one changed or removed shows; their order among themselves is not checked.
   */
  unlinked?: number;
  brokenAtSeq?: number;
  /** When the entry where the check stopped was written. */
  brokenAt?: string;
  reason?: string;
  /**
   * Places where the log split into two chains because two copies of the app wrote to it at once
   * (before the app checked for that). Every entry still links to an earlier one; none is missing.
   * Each gives when the split began and ended, and how many entries are on the side branch.
   */
  forks?: { from: string; to: string; entries: number }[];
}

// ---------- Conversation (provider-neutral) ----------

export interface ToolCall {
  id: string;
  name: string;
  input: unknown;
}

/**
 * A picture held in the evidence store: an image file, the scan on one page of a PDF, the frame of a
 * video at one moment, or a sheet of frames spread across part of a video.
 */
export interface ImageRef {
  evidenceId: string;
  page?: number;
  atSeconds?: number;
  sheet?: { start: number; end: number; count: number };
  /** 'small' is a survey-size picture (about 768 px); absent is the full size for reading text. */
  size?: 'small';
}

export interface ToolResult {
  id: string;
  name: string;
  content: string;
  isError: boolean;
  /** Pictures shown to the model with this result. Stored as references; the bytes stay in the evidence store. */
  images?: ImageRef[];
  /**
   * For a delegated task: the helper's whole working history. Kept with the session and searchable, never sent
   * to the model that delegated it, which sees only content, the helper's report.
   */
  delegated?: DelegatedRun;
  /** Set only on the copy a window is sent, when content is the start of a longer result: the whole length. */
  contentChars?: number;
  /** When the tool started, and how many milliseconds it took. Absent on results saved before these were kept. */
  startedAt?: string;
  ms?: number;
  /**
   * The model was not sent what this tool returned: the provider of the named model profile refused it for its
   * content (code as the provider gave it). content then says so in place of what the tool returned.
   */
  withheld?: Withheld;
}

/** A tool result the model was not sent because its provider refused it, and what came of it. */
export interface Withheld {
  /** The model profile whose provider refused it, and the provider's code. */
  profile: string;
  code: string;
  /** What the result held, where the tool says: the document and the pages it returned ("561-615"). */
  evidenceId?: string;
  name?: string;
  pages?: string;
  /** The backup reader that read it instead, by profile name, when the project has one. */
  readBy?: string;
}

/**
 * Pages in a project that a model was not sent because its provider refused them, gathered from the sessions.
 * readLater: a later reading of the same pages by any model in the project, so the gap is closed.
 */
export interface UnreadPassage {
  evidenceId: string;
  name: string;
  /** As the reading tool gave them, e.g. "561-615". */
  pages: string;
  /** The model profile whose provider refused them, and its code. */
  refusedBy: string;
  code: string;
  chatId: string;
  chatTitle: string;
  at: string;
  /** Read since by another reading: the profile that read them, or the backup reader. */
  readLater?: { by: string; chatId: string; at: string };
}

/** The tool the assistant hands a self-contained piece of work to a helper with. */
export const DELEGATE_TOOL = 'delegate_task';

/** One piece of work done by a helper the assistant started, from the brief it was given to its report. */
export interface DelegatedRun {
  id: string;
  title: string;
  /** The brief, as the helper was given it. */
  task: string;
  /** Every step the helper took: its model turns and what its tools returned. */
  turns: Turn[];
  startedAt: string;
  endedAt: string;
  /** refused: the model's provider refused the helper's brief itself for its content, so it could not start. */
  outcome: 'done' | 'limit' | 'stopped' | 'failed' | 'refused';
}

/** The tool a helper asks the assistant that started it a question with. The reviewer is asked when the assistant cannot answer. */
export const HELPER_ASK_TOOL = 'ask_assistant';

/** The reply that lets a helper at its step limit go on: what the "Let it go on" button sends. Any other stops it. */
export const HELPER_GO_ON = 'go on';

/** Where a helper is in its task, for the reviewer's screen while it works. */
export interface HelperStatus {
  /** The delegate_task call the helper is answering. */
  callId: string;
  title: string;
  /** Model calls it has made so far. */
  steps: number;
  /** The tool it is running now, or null while it waits on the model. */
  doing: ToolCall | null;
  /** A question it is waiting on an answer to: the assistant's, or, when the assistant cannot answer, the reviewer's. */
  /**
   * A question it is waiting on. `goOn`: it reached its step limit and asks the reviewer whether it may go on,
   * answered with two buttons rather than words.
   */
  question?: { id: string; text: string; to: 'assistant' | 'reviewer'; goOn?: true };
  /** Handed over but not started: as many helpers as may work at once are at work, and it starts when one finishes. */
  queued?: boolean;
  /** When it started on its task. */
  startedAt?: string;
  /** When it began what it is doing now: waiting on the model, or running a tool. */
  stepSince?: string;
  /**
   * The tools it has called so far, in order, each with what it returned once it has (the start of it: enough to say
   * what happened), and when it began and ended. So its work can be followed while it is under way.
   */
  taken?: HelperStep[];
}

export interface HelperStep {
  call: ToolCall;
  /** The file, folder or document it is about, by name, where the app knows it. */
  about?: string;
  result?: { content: string; isError: boolean; withheld?: ToolResult['withheld'] };
  at: string;
  done?: string;
}

/** The tool the assistant uses to put questions to the person. Its turn ends when it is called. */
export const ASK_TOOL = 'ask_reviewer';
export interface AskQuestion {
  question: string;
  why?: string;
  options: { label: string; description?: string }[];
  allow_several?: boolean;
}

export type Turn =
  | { role: 'user'; text: string; by: string; at: string }
  | {
      role: 'assistant';
      text: string;
      toolCalls: ToolCall[];
      profileId: string;
      model: string;
      at: string;
      note?: string;
      /** Set when the assistant stopped because it reached its step limit for one message, not because it was done. */
      limitReached?: boolean;
      /** Provider-native content, replayed verbatim when the same profile continues the chat. */
      raw?: unknown;
      /** What the model wrote while thinking, where the provider returned it. */
      reasoning?: string;
      /** The thinking level asked for, when the reviewer chose one. */
      thinking?: Thinking;
      /** How many tokens the conversation came to with this answer, where the provider says. */
      contextTokens?: number;
      /** How many milliseconds the model took over this step, from sending to the last word. */
      ms?: number;
      /** How long it thought first, encrypted thinking included: from sending until the last of its thinking arrived. */
      thinkingMs?: number;
    }
  | { role: 'tool'; results: ToolResult[] }
  /**
   * Where the conversation had grown too long for the model and was summarized. Everything before it stays on
   * record and on screen; from here the model is sent this summary in place of what came before.
   */
  | {
      role: 'summary';
      text: string;
      at: string;
      profileId: string;
      model: string;
      /** The reviewer's message that was still being answered when the summary was made, sent on with it word for word. */
      pending?: string;
      /**
       * What the app's own records said the session had done by then (documents opened, pages read, findings
       * recorded), sent on with the summary so that these do not rest on the model's account of them.
       */
      ledger?: string;
    };

export interface ChatMeta {
  id: string;
  projectId: string;
  title: string;
  createdAt: string;
  createdBy: string;
  /** Empty for a teammate's conversation: model profiles are per computer. */
  modelProfileId: string;
  /** "<profile name> · <model id>" at the time the review was started. */
  modelLabel?: string;
  /** The provider's model this review answers with, when it is not the one the profile was set up with. */
  modelId?: string;
  /** Computed, for this computer's own sessions: the assistant is working in it right now. */
  running?: boolean;
  /** Open to the project's owners and reviewers, who can all send in it, one turn at a time. */
  shared?: boolean;
  /** Put away by its starter: left out of the session list unless archived sessions are shown. */
  archived?: boolean;
}

export interface Chat extends ChatMeta {
  turns: Turn[];
  /**
   * Computed, for this computer's own sessions: how many tokens of the session the next model call carries, the
   * size at which it is summarized for the model, and how many tokens the model takes in one request, with where
   * that figure comes from (ContextSource's, or "unknown" when it is the app's assumption for any model).
   */
  context?: { used: number; limit: number; window: number; windowFrom: 'set' | 'listed' | 'assumed' | 'unknown' };
}

/** Sent as a message, it has the session summarized for the model now instead of when it has grown too long. */
export const COMPACT_COMMAND = '/compact';

/** A message sent while the assistant was answering: it goes out when the answer is finished. */
export interface QueuedMessage {
  id: string;
  text: string;
  at: string;
  thinking?: Thinking;
}

/** What the assistant has written so far in the step under way, and the step it is taking, if any. */
export interface LiveStep {
  text: string;
  reasoning: string;
  call: ToolCall | null;
  /** Helpers still at work, by the delegate_task call each is answering. */
  helpers: HelperStatus[];
  /** What the tools and helpers of the answer under way have returned, including reports not yet saved with the session. */
  results: ToolResult[];
  /**
   * When the answer under way last did something visible (a step started or ended, a helper reported, it began
   * again), in milliseconds since 1970: what the screen counts the waiting from, so leaving and coming back keeps it.
   */
  since?: number;
}

export type AgentEvent =
  | { chatId: string; type: 'text'; delta: string }
  /** What the model writes while thinking, as it writes it. */
  | {
      chatId: string;
      type: 'reasoning';
      delta: string;
      /** Thinking that arrives encrypted: delta is empty. */ hidden?: true;
    }
  | { chatId: string; type: 'tool_start'; call: ToolCall }
  | { chatId: string; type: 'tool_end'; result: ToolResult }
  /** A helper moved on: a step taken, a tool started, a question asked or answered. */
  | { chatId: string; type: 'helper'; status: HelperStatus }
  | { chatId: string; type: 'turn_saved' }
  /** The session is being summarized for the model; the next saved turn is the summary. */
  | { chatId: string; type: 'compacting' }
  /** The connection dropped partway through a step: what was shown of it is taken away, and the step is sent again. */
  | { chatId: string; type: 'retrying' }
  | { chatId: string; type: 'done' }
  /** A queued message has gone out: the assistant is answering it now. */
  | { chatId: string; type: 'started'; text: string; by: string }
  /** The messages waiting to be sent in this session once the assistant has finished, oldest first. */
  | { chatId: string; type: 'queue'; queue: QueuedMessage[] }
  | { chatId: string; type: 'error'; message: string }
  /** A teammate sent a message in their review; what follows is their assistant's answer as it is written. */
  | { chatId: string; type: 'remote_start'; by: string; text: string }
  /** A teammate is typing in this review. */
  | { chatId: string; type: 'typing'; by: string }
  /** How far a long job has got, such as a transcription. chatId is the job's own id, as "transcribe:<evidenceId>". For speech, done and total are seconds of the recording. */
  | { chatId: string; type: 'progress'; done: number; total: number; step: string }
  /** A speech transcription changed: where it has got to, what it has written so far, or how it ended. */
  | { chatId: string; type: 'speech_job'; job: SpeechJob }
  /** A transcript sent as a batch moved on: more pages answered, saved, or ended without a copy. */
  | { chatId: string; type: 'batch_job'; job: BatchJob }
  /** A document's pictures are being read by text recognition, or have just been: the job's last word ends it. */
  | { chatId: string; type: 'ocr_job'; job: OcrJob };

/**
 * A document whose scanned pages or picture are being read by text recognition on this computer, from the first
 * page until the last. Kept only while it runs: the text read is cached with the document after.
 */
export interface OcrJob {
  /** "ocr:<evidenceId>", or "transcribe:<evidenceId>" for a transcript a model is writing. */
  id: string;
  /** A transcript a model is writing, page by page, rather than a reading by text recognition. */
  kind?: 'transcribe';
  /** For a transcript: the model writing it ("Qwen Token Plan · qwen3.8-flash"), and what it is doing now. */
  by?: string;
  step?: string;
  projectId: string;
  evidenceId: string;
  name: string;
  stage: 'reading' | 'done' | 'failed';
  /** Pages read so far, of the pages to read. */
  done: number;
  total: number;
  /** What `done` and `total` count when it is not pages: an Outlook data file's reading counts its messages. */
  counting?: 'messages';
  startedAt: string;
}

/**
 * A transcript sent to the model's service as one batch, to be answered within 24 hours at a lower price. Kept
 * on disk, so the app picks it up again after a restart and saves the copy when the answers are in.
 */
export interface BatchJob {
  /** "batch:<evidenceId>:<time>". */
  id: string;
  projectId: string;
  evidenceId: string;
  name: string;
  from: 'pictures' | 'ocr';
  profileId: string;
  /** As the profile was named when the batch was sent. */
  profileName: string;
  model: string;
  /** The batch's id at the service. */
  batchId: string;
  /** Who sent it. */
  by: string;
  stage: 'waiting' | 'saving' | 'done' | 'failed' | 'canceled';
  /** Pages answered so far, of the pages sent. */
  done: number;
  total: number;
  sentAt: string;
  checkedAt?: string;
  finishedAt?: string;
  /** The copy, once saved. */
  resultId?: string;
  error?: string;
  /** The computer's addresses when it was sent, recorded with each answer. */
  client?: Record<string, unknown>;
}

/**
 * One speech transcription, from the moment it is asked for until it is put away. Kept by the app while it is
 * open, so it can be followed from anywhere, including after the window that started it is closed.
 */
export interface SpeechJob {
  /** "speech:<evidenceId>". */
  id: string;
  projectId: string;
  evidenceId: string;
  name: string;
  language: string;
  /** Who asked: a person on this computer, or the assistant on their behalf. */
  by: 'person' | 'assistant';
  stage: 'download' | 'reading' | 'starting' | 'writing' | 'saving' | 'done' | 'failed' | 'stopped';
  /** For "download", bytes; otherwise seconds of the recording. */
  done: number;
  total: number;
  /** Seconds of sound with something in it: what the recognizer has heard so far, and will hear in all. Silence is skipped. */
  heard: number;
  toHear: number;
  startedAt: string;
  /** When the recognizer began writing, for the time left. */
  writingSince?: string;
  finishedAt?: string;
  /** How loud the recording is along its length, 0 to 1, in up to 160 steps. Set once the sound is unpacked. */
  map?: number[];
  /** Stretches skipped as too quiet to hold speech, in seconds. */
  skipped?: [number, number][];
  /** The latest lines written, newest last. */
  lines: { start: number; text: string }[];
  lineCount: number;
  /** The transcript, once saved. */
  resultId?: string;
  error?: string;
}

// ---------- IPC contract ----------

export interface AppState {
  workspace: Workspace;
  settings: Settings;
  connections: Connection[];
  projects: Project[];
  oauthRedirectUri: string;
  /** Providers this build can sign in to without the organization registering its own app. */
  builtInCloud: CloudProvider[];
  /** The host of the sign-in service a built-in Box sign-in goes through, for telling the person. Null when there is none. */
  boxSignInHost: string | null;
  dataDir: string;
  /** Speech transcriptions running, or finished and not yet put away. */
  speechJobs: SpeechJob[];
  /** Transcripts sent as a batch: waiting for answers, or ended and not yet put away. */
  batchJobs: BatchJob[];
  /** Documents being read by text recognition now. */
  ocrJobs: OcrJob[];
  sync: SyncState;
  workspaceProvider: WorkspaceProviderState;
  /** Development only: cloud connections are served from a folder on this computer instead of a real provider. */
  demoDrive: boolean;
  /** True on a first run: nothing is set up and the welcome has not been finished or skipped. */
  firstRun: boolean;
}

export interface ModelTestResult {
  ok: boolean;
  /** The model that answered, or the error the endpoint returned. */
  message: string;
  ms: number;
}

/** A provider's model: the model profile it is reached through, and which of its models. */
export interface ModelPick {
  profileId: string;
  model: string;
}

export interface ProviderModels {
  profileId: string;
  /** The profile's own model first, then the rest the provider lists that can hold a conversation. */
  models: string[];
  /** Why the provider's list could not be fetched, when it could not. */
  error?: string;
}

export interface SettingsPatch {
  keepCopies?: boolean;
  cloud?: {
    dropbox?: { clientId: string };
    onedrive?: { clientId: string; tenant: string };
    box?: { clientId: string; clientSecret?: string };
  };
  defaultModelProfileId?: string | null;
}

/** The speech model: whether speech can be written out on this computer yet. */
export interface SpeechModelState {
  /** False where the app cannot recognise speech at all (no recognizer was supplied). */
  available: boolean;
  /** The model's files are on this computer. */
  ready: boolean;
  label: string;
  /** Size of the download, in bytes. */
  bytes: number;
  /** Where it is downloaded from, and the folder it is kept in, for a computer that has to be given the files by hand. */
  source: string;
  folder: string;
  files: string[];
  /** Model connections with a key on this computer whose server can write out speech instead (Groq, DeepInfra, OpenRouter). */
  hosts: { profileId: string; name: string; host: string; label: string }[];
}

export type ExportFormat = 'pdf' | 'docx' | 'json' | 'xlsx';

/** A saved export: where it went, and the fingerprint the audit log recorded for it. */
export interface ExportResult {
  file: string;
  sha256: string;
  bytes: number;
}

/** A word on a scanned page and where it sits, as fractions of the page's width and height. */
export interface ScanWord {
  text: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** How sure the recognizer was of this word, 0 to 100. Words kept before this was recorded have none. */
  confidence?: number;
}

/**
 * A table found on a page text recognition read, from where its words sit: its cells by row then column ('' for an
 * empty one, the same number of columns in every row; the first row is the heading), and its box on the page as
 * fractions of the page's width and height.
 */
export interface PageTable {
  rows: string[][];
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * A person's decision that a table text recognition found on one page of one document is not a table. It is stored
 * against the file (a part's page is the file's page), by the document's fingerprint, so it applies to that content
 * and no other. The table is told by where it sits on the page, not by a number, so the decision still holds when
 * the document is read again and the same table is found again.
 */
export interface TableDismissal {
  id: string;
  projectId: string;
  /** The document it was decided on: the file, not a part cut from it. */
  evidenceId: string;
  sha256: string;
  /** The page of that document, from 1. */
  page: number;
  /** Where the table sat on the page, as fractions of its width and height, when it was found. */
  box: { x0: number; y0: number; x1: number; y1: number };
  /** Its cells as they were found, so the table can be named in the panel and a quote of its rows still checks. */
  rows: string[][];
  /**
   * The page's body as it was read and as it was written with this table, and those dismissed on the page before it,
   * as lines, when it was dismissed. A reading that has no words' places (one taken from the document's text version)
   * is written from these, so the dismissal holds without the document being read again.
   */
  lines?: { before: string; after: string };
  by: string;
  at: string;
}

/** A table that was dismissed on a page, as the panel lists it for a way back. */
export interface DismissedTable {
  id: string;
  rows: number;
  columns: number;
  /** The words of its heading row, to tell it from another dismissed on the same page. */
  heading: string;
  /** Whether the page is written without it now. Not so while the words the page was read from are not kept here: it applies when the document is read next. */
  applied: boolean;
}

// The calls the screens can make are in ./api; they are re-exported here so one import serves both.
export * from './api';
