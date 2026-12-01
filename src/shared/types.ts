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
export type Thinking = 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export const THINKING_ORDER: Thinking[] = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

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
  /** local = not connected; online = in step with the server; offline = showing the last copy fetched. */
  status: 'local' | 'online' | 'offline' | 'error';
  message?: string;
  /** Log entries recorded on this computer and not yet accepted by the server. */
  pendingAuditEvents: number;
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
  /**
   * What this computer has learned about which models can read pictures, keyed by visionKey().
   * Filled from provider model lists that say so, and from transcriptions that worked or were refused.
   */
  visionModels?: Record<string, boolean>;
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
  /** Folder the review is confined to; null means the whole drive (or the whole local folder). */
  root: CloudEntry | null;
  addedBy: string;
  addedAt: string;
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
export interface MoveTarget { connectionId: string; root: CloudEntry | null }

/** How the documents on record were found in the cloud folders chosen. */
export interface MovePlan {
  matched: { evidenceId: string; name: string; from: string; to: string }[];
  /** No file with the same fingerprint was found. `changed` names a file of the same name whose content differs. */
  missing: { evidenceId: string; name: string; from: string; changed?: string }[];
  /** Folders on this computer with no cloud folder chosen yet, by name. */
  unchosen: string[];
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
export interface FileNotePatch { title?: string; category?: string; tags?: string[]; authoredAt?: string; authoredBasis?: string }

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
}

export interface FileIndex {
  /** Files with labels. */
  files: FileNote[];
  links: FileLink[];
  /** Every other file found in the project's folders, with no labels yet. Labeling one moves it to `files`. */
  others: FileNote[];
  /** Documents the app made from the project's files, each with the key of the file it came from where that is known. */
  /** basedOn: for a document the assistant wrote, the names of the documents it is based on. */
  derived: { record: EvidenceRecord; parentKey: string | null; parentName: string; basedOn?: string[] }[];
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
  unit: 'page' | 'section' | 'frame';
  page: number;
  /** The words around the first match on the page. */
  snippet: string;
  /** The page was read by OCR. */
  ocr?: boolean;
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
}

export interface SearchIndexStatus { files: number; searchable: number; pages: number; skipped: number; builtAt: string | null; bytes: number }

// ---------- Highlights and comments ----------

export const HIGHLIGHT_COLORS = ['yellow', 'green', 'blue', 'pink', 'orange', 'purple', 'teal'] as const;
export type HighlightColor = (typeof HIGHLIGHT_COLORS)[number];

/**
 * A highlighted passage, with an optional comment. It is anchored by the page and the exact words,
 * not by coordinates, so it holds for any rendering of the same document.
 */
/** A box on a page, as fractions of its width and height from the top left. */
export interface PageRegion { x0: number; y0: number; x1: number; y1: number }

/** The kinds of value the cross-file checks look for in more than one file. */
export type IdentifierKind = 'reference' | 'iban' | 'amount' | 'email';

/** What the project's cross-file checks found: leads to read, worked out without a model. */
export interface TriageReport {
  checkedAt: string;
  /** Member who ran the check from the Cross-checks tab; the one teammates see in a shared project. */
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
  shared: { kind: IdentifierKind; label?: string; value: string; files: { evidenceId: string; name: string; page: number; context: string }[] }[];
  /** Points about single files, and about versions that disagree with one another. */
  flags: { evidenceId: string; name: string; notes: string[] }[];
}

/** A highlight as listed across a project. */
export type HighlightEntry = Annotation & { fileName: string; unit: 'page' | 'section' | 'frame' };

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
  origin?: { evidenceId: string; name: string; unit?: 'page' | 'section' | 'frame'; page?: number };
  /** A member id, or "agent:<member id>" when the assistant made it. */
  by: string;
  at: string;
  updatedAt?: string;
}

// ---------- Frames captured from a video ----------

/** A note placed on a captured frame. `x` and `y` say where, as fractions of the picture's width and height. */
export interface FrameNote { id: string; x: number; y: number; text: string }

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
}

/** What the document viewer needs to show one document. */
export interface ViewedDocument {
  record: EvidenceRecord;
  /** "pdf" can be shown and marked up; "text" is shown as its stored sections and marked up by section; "video" is played, and frames captured from it; "image" is shown; "other" cannot be shown. */
  kind: 'pdf' | 'text' | 'video' | 'image' | 'other';
  /** Where the player reads the video from, for this viewing only. */
  media?: string;
  /** Shown above the document when what is shown is not quite what was asked for, saying why. */
  notice?: string;
  /** The picture, as a data address, when kind is "image". */
  image?: string;
  /** Frames captured from this video; for a captured frame's own page, the one capture it is. */
  grabs: FrameGrab[];
  /** Base64 of the PDF, when kind is "pdf". */
  pdf?: string;
  /**
   * When kind is "text": the document's text as the app stores and checks it, one string per section.
   * Highlights and quotes are anchored to a section number and the words in it.
   */
  sections?: string[];
  /** What each of `sections` is: a "section" the app split the text into, or a "page" or "frame" it was read from. */
  unit?: 'page' | 'section' | 'frame';
  /** The frozen copy already made from this document, if there is one. */
  frozenId?: string;
  annotations: Annotation[];
  /** Passages findings quote from this document, shown alongside the highlights. */
  citations: { findingId: string; title: string; status: FindingStatus; page: number; quote: string }[];
  /** Findings and notes written about this document as a whole. */
  about: { findingId: string; title: string; status: FindingStatus }[];
  /** The labels on the file this document came from, if it has any yet. */
  note: FileNote | null;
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

export interface EvidenceRecord {
  id: string;
  projectId: string;
  sourceId: string;
  provider: SourceProvider;
  fileRef: string;
  name: string;
  path: string;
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
    evidenceId: string; sha256: string;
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
     */
    method: 'ocr-text' | 'frozen-pdf' | 'model-transcript' | 'speech-transcript' | 'video-frame' | 'assistant-document' | 'picture-copy';
    engine: string;
    atSeconds?: number;
    chatId?: string;
    basedOn?: string[];
  };
  /** Set when the project was moved into a team workspace and this document found in cloud storage: where it was on record before. */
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
  unit: 'page' | 'section' | 'frame';
  /** Videos: the moment, in seconds, of the frame the quote was read from. */
  atSeconds?: number;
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

export interface AuditEntry {
  seq: number;
  ts: string;
  /** Member id, or "agent" for actions the model initiated. */
  actor: string;
  projectId: string | null;
  action: string;
  detail: Record<string, unknown>;
  prevHash: string;
  hash: string;
}

export interface AuditVerification {
  ok: boolean;
  count: number;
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
}

export interface ToolResult {
  id: string;
  name: string;
  content: string;
  isError: boolean;
  /** Pictures shown to the model with this result. Stored as references; the bytes stay in the evidence store. */
  images?: ImageRef[];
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
    }
  | { role: 'tool'; results: ToolResult[] };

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
}

export interface Chat extends ChatMeta {
  turns: Turn[];
}

/** A message sent while the assistant was answering: it goes out when the answer is finished. */
export interface QueuedMessage { id: string; text: string; at: string; thinking?: Thinking }

export type AgentEvent =
  | { chatId: string; type: 'text'; delta: string }
  /** What the model writes while thinking, as it writes it. */
  | { chatId: string; type: 'reasoning'; delta: string }
  | { chatId: string; type: 'tool_start'; call: ToolCall }
  | { chatId: string; type: 'tool_end'; result: ToolResult }
  | { chatId: string; type: 'turn_saved' }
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
  | { chatId: string; type: 'batch_job'; job: BatchJob };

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
  sync: SyncState;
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

export type ExportFormat = 'pdf' | 'json';

/** A saved export: where it went, and the fingerprint the audit log recorded for it. */
export interface ExportResult { file: string; sha256: string; bytes: number }

/** A word on a scanned page and where it sits, as fractions of the page's width and height. */
export interface ScanWord { text: string; x0: number; y0: number; x1: number; y1: number }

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
  listEndpointModels(input: { baseUrl: string; apiKey?: string; profileId?: string; kind?: 'anthropic' }): Promise<{ id: string; label?: string }[]>;
  removeModelProfile(id: string): Promise<void>;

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

  listChats(projectId: string): Promise<ChatMeta[]>;
  /** `modelId` picks one of the provider's models other than the one the profile was set up with. */
  createChat(projectId: string, modelProfileId: string, modelId?: string): Promise<ChatMeta>;
  getChat(chatId: string): Promise<Chat>;
  /** thinking: how hard the model thinks for this message; left out, the profile's own setting applies. */
  /** Sends the message, or, while the assistant is answering, queues it to go out when it has finished. */
  sendMessage(chatId: string, text: string, opts?: { thinking?: Thinking }): Promise<{ queued: boolean }>;
  cancelRun(chatId: string): Promise<void>;
  /** The messages waiting in this session. */
  listQueued(chatId: string): Promise<QueuedMessage[]>;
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
  /** The screen shows this shared session (or no longer does): watch its queue, and run what is this computer's to run. */
  watchChat(chatId: string, open: boolean): Promise<void>;

  listFindings(projectId: string): Promise<Finding[]>;
  /** Every highlight in the project, newest first, with the name of the document each is in. */
  listHighlights(projectId: string): Promise<HighlightEntry[]>;
  /** Check every acquired document against the others: copies, versions, shared numbers and sums, and points about single files. */
  crossCheckFiles(projectId: string): Promise<TriageReport>;
  /** The project's latest cross-check on this computer, or null if it has never been run here. */
  lastCrossCheck(projectId: string): Promise<TriageReport | null>;
  /** How far a cross-check running on this computer has got, or null when none is running. */
  crossCheckProgress(projectId: string): Promise<{ done: number; total: number; step: string } | null>;
  setFindingStatus(findingId: string, status: FindingStatus): Promise<void>;
  addFinding(projectId: string, input: FindingInput): Promise<Finding>;
  listEvidence(projectId: string): Promise<EvidenceRecord[]>;
  verifyEvidence(projectId: string): Promise<{ checked: number; failed: string[]; unreachable: number }>;
  /** Open a document in the viewer. Recorded as an access, like any other reading of it. */
  viewDocument(projectId: string, evidenceId: string): Promise<ViewedDocument>;
  /**
   * For a scanned page read by OCR: each line's words with their boxes, as fractions of the page.
   * Null when the page has its own text or no picture to read.
   */
  scanWords(projectId: string, evidenceId: string, page: number): Promise<ScanWord[][] | null>;
  /** A screen has a document open (true) or has closed it (false). While it is open its copy is kept, so it is not fetched again. */
  keepOpen(projectId: string, evidenceId: string, open: boolean): Promise<void>;
  /** Make a fixed PDF from a text document so it can be highlighted and commented on. Returns the new record's id. */
  freezeDocument(projectId: string, evidenceId: string): Promise<string>;
  /**
   * Have a model write a scan or photograph out as Markdown in the original's layout, one page picture per call,
   * and keep it as evidence under the original. Returns the new record's id.
   */
  /**
   * Makes a Markdown transcript of a scan, from pictures of its pages or from its OCR text. From OCR
   * text, a formatted PDF of the transcript is made too and its id returned; otherwise the transcript's.
   */
  transcribeDocument(projectId: string, evidenceId: string, profileId: string, from?: 'pictures' | 'ocr'): Promise<string>;
  /** Sends the pages as one batch, answered within 24 hours for less. The copy is saved when the answers come back. */
  batchTranscribe(projectId: string, evidenceId: string, profileId: string, from: 'pictures' | 'ocr'): Promise<BatchJob>;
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
  saveAnnotation(projectId: string, input: { id?: string; evidenceId: string; page: number; quote: string; region?: PageRegion; point?: { x: number; y: number }; color: HighlightColor; comment: string }): Promise<Annotation>;
  removeAnnotation(projectId: string, annotationId: string): Promise<void>;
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
  /** Set a file's labels by hand. Fields left out are unchanged; an empty string clears one. */
  saveFileNote(projectId: string, key: string, patch: FileNotePatch): Promise<void>;
  /** Label the file a document came from, whether or not it has been labeled before. */
  saveDocumentNote(projectId: string, evidenceId: string, patch: FileNotePatch): Promise<void>;
  removeFileLink(projectId: string, linkId: string): Promise<void>;
  /** Choose files on this computer and add them to the project. They are copied into the app's own folder and go nowhere else. Returns their names. */
  uploadFiles(projectId: string): Promise<string[]>;
  /** Change which model answers from now on in a review. */
  setChatModel(chatId: string, modelProfileId: string, modelId?: string): Promise<void>;
  /** For each connected provider, the models it offers. A provider that cannot be asked lists only its configured model. */
  listProviderModels(): Promise<ProviderModels[]>;
  listAudit(projectId: string | null, limit: number): Promise<AuditEntry[]>;
  verifyAudit(): Promise<AuditVerification>;
  /**
   * Saves the review where the person chooses and returns where it went and its SHA-256 (the same one
   * the audit log records), or null if they cancel.
   * "pdf": a report to read, with findings, documents, models and their providers' data policies, every
   * conversation and the audit trail. "json": the same records as data, without conversations.
   */
  exportProject(projectId: string, format?: ExportFormat): Promise<ExportResult | null>;
  /** Shows a file this app exported in the system's file manager. Refuses any other path. */
  showExportedFile(file: string): Promise<void>;
  /**
   * Saves a PDF where the person chooses: for a PDF, the original with its highlights drawn on and
   * numbered, followed by the comments and findings; otherwise the comments and findings alone.
   * pictures: area highlights as PNG data addresses; places: where each quoted highlight sits on its
   * page; both by highlight id. Returns the path, or null if canceled.
   */
  /** Whether the speech model is on this computer, and how big the download is if it is not. */
  speechModel(): Promise<SpeechModelState>;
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
  exportDocumentReview(projectId: string, evidenceId: string, extras?: { pictures?: Record<string, string>; places?: Record<string, PageRegion[]> }): Promise<string | null>;
  /**
   * Saves one session as a PDF where the person chooses: every message, every reply and every step the
   * assistant took with its result. Returns where it went and its SHA-256 (as logged), or null if canceled.
   */
  exportChat(chatId: string): Promise<ExportResult | null>;
  /** Saves a copy of a document the app made (checked against its fingerprint) where the person chooses. Returns the path, or null if canceled. */
  saveCopyOf(projectId: string, evidenceId: string): Promise<string | null>;
  /** Shows the file a saved document was written to in a folder on this computer, in the system's file manager. */
  showSavedFile(evidenceId: string): Promise<void>;
}

export const API_METHODS: (keyof Api)[] = [
  'getState', 'openDocumentWindow', 'scanWords', 'keepOpen', 'updateWorkspace', 'saveMember', 'removeMember',
  'saveSettings', 'saveModelProfile', 'testModelProfile', 'listEndpointModels', 'removeModelProfile',
  'syncJoin', 'syncJoinSso', 'syncCreateCloud', 'listMovableProjects', 'setReviewer', 'planMove', 'moveProject', 'syncSignOut', 'setProfile', 'finishWelcome', 'inviteMember', 'inviteComputer', 'listComputers', 'setComputerVerified', 'notifyTyping',
  'connectCloud', 'removeConnection', 'listCloudFolder',
  'createProject', 'updateProject', 'deleteProject', 'addSource', 'addLocalFolder', 'removeSource',
  'listChats', 'createChat', 'getChat', 'sendMessage', 'cancelRun', 'listQueued', 'removeQueued', 'resumeQueue', 'setChatShared', 'watchChat',
  'listFindings', 'listHighlights', 'crossCheckFiles', 'lastCrossCheck', 'crossCheckProgress', 'setFindingStatus', 'addFinding', 'listEvidence', 'verifyEvidence',
  'viewDocument', 'freezeDocument', 'transcribeDocument', 'batchTranscribe', 'checkBatches', 'cancelBatch', 'dismissBatchJob', 'speechModel', 'downloadSpeechModel', 'transcribeSpeech', 'cancelSpeech', 'dismissSpeechJob', 'saveAnnotation', 'removeAnnotation', 'captureFrame', 'saveFrameGrab', 'removeFrameGrab', 'frameImage',
  'searchProject', 'openSourceFile', 'openSourceFolder', 'searchIndexStatus', 'deleteSearchIndex',
  'listFileIndex', 'saveFileNote', 'saveDocumentNote', 'removeFileLink', 'uploadFiles', 'setChatModel', 'listProviderModels',
  'listAudit', 'verifyAudit', 'exportProject', 'showExportedFile', 'exportDocumentReview', 'exportChat', 'saveCopyOf', 'showSavedFile',
];

/**
 * The methods that change nothing, on this computer or on the workspace server. Every other method
 * counts as the person having done something, so the next screen fetches teammates' changes before
 * it shows anything. A new method is a change until it is listed here.
 */
export const API_READS: ReadonlySet<keyof Api> = new Set<keyof Api>([
  'getState', 'scanWords', 'keepOpen', 'openDocumentWindow', 'testModelProfile', 'listEndpointModels', 'listProviderModels',
  'listMovableProjects', 'planMove', 'listComputers', 'notifyTyping', 'listCloudFolder',
  'listChats', 'getChat', 'cancelRun', 'listQueued',
  'listFindings', 'listHighlights', 'lastCrossCheck', 'crossCheckProgress', 'listEvidence', 'verifyEvidence', 'viewDocument', 'frameImage',
  'speechModel', 'searchProject', 'openSourceFolder', 'searchIndexStatus', 'listFileIndex',
  'listAudit', 'verifyAudit', 'showExportedFile', 'showSavedFile',
]);
