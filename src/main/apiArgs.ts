import { z } from 'zod';
import { COMPACT_PERCENT_MAX, COMPACT_PERCENT_MIN, CONTEXT_WINDOW_MAX, CONTEXT_WINDOW_MIN } from '../shared/context';
import { MODEL_LIST_MAX } from '../shared/providers';
import { type Api, HIGHLIGHT_COLORS, THINKING_ORDER } from '../shared/types';

/**
 * What each call from a screen may carry, checked in the main process before the call runs. The
 * screens are the app's own code, but they also draw documents and model output, so the main
 * process does not take their word for the shape of a request: the number of arguments and the
 * type of every id, flag and number are checked here, and every object is checked field by field.
 */

/** An id, a reference, an address or a short name. */
const id = z.string().max(4000);
/** Text a person typed or selected, or a picture as base64. */
const text = z.string().max(40_000_000);
const flag = z.boolean();
const num = z.number().finite();
const from = z.enum(['pictures', 'ocr']);
const opt = <T extends z.ZodType>(t: T) => t.optional();
/** A provider's model profile and one of its models. */
const modelPick = z.object({ profileId: id, model: id }).strict();
/** A plain object whose named fields have these types. Fields it does not name are left for the method, which reads only the ones it knows. */
const shape = <T extends z.ZodRawShape>(fields: T) => z.looseObject(fields);
const role = z.enum(['owner', 'reviewer', 'viewer']);
const cloudEntry = shape({
  ref: id,
  kind: z.enum(['file', 'folder']),
  name: id,
  path: id,
  size: opt(num),
  modifiedAt: opt(id),
  version: opt(id),
  providerHash: opt(shape({ algo: id, value: id })),
  ancestorRefs: opt(z.array(id).max(200)),
});
const moveTarget = shape({ connectionId: id, root: cloudEntry.nullable() });
const moveTargets = z.record(id, moveTarget);
const region = shape({ x0: num, y0: num, x1: num, y1: num });
const fileNotePatch = shape({
  title: opt(id),
  category: opt(id),
  tags: opt(z.array(id).max(200)),
  authoredAt: opt(id),
  authoredBasis: opt(id),
});

const workspacePatch = shape({ name: opt(id), currentMemberId: opt(id) });
const member = shape({ id: opt(id), name: id, email: id, role, status: opt(z.enum(['active', 'invited'])) });
const settingsPatch = shape({
  keepCopies: opt(flag),
  cloud: opt(
    shape({
      dropbox: opt(shape({ clientId: id })),
      onedrive: opt(shape({ clientId: id, tenant: id })),
      box: opt(shape({ clientId: id, clientSecret: opt(id) })),
    }),
  ),
  defaultModelProfileId: opt(id.nullable()),
});
const modelProfile = shape({
  id: opt(id),
  name: id,
  kind: z.enum(['anthropic', 'openai-compatible']),
  model: id,
  baseUrl: opt(id),
  effort: opt(z.enum(['low', 'medium', 'high', 'xhigh', 'max'])),
  dataPolicy: text,
  zdrOnly: opt(flag),
  contextWindow: opt(z.number().int().min(CONTEXT_WINDOW_MIN).max(CONTEXT_WINDOW_MAX)),
  compactPercent: opt(z.number().int().min(COMPACT_PERCENT_MIN).max(COMPACT_PERCENT_MAX)),
  skipReasoning: opt(flag),
  modelList: opt(shape({ mode: z.enum(['allowed', 'removed']), models: z.array(id).max(MODEL_LIST_MAX) })),
  modelAliases: opt(z.record(id, id)),
  // Shown by the screens and sent back with the rest; the main process works it out itself and ignores it.
  hasKey: opt(flag),
});
const endpointModels = shape({ baseUrl: id, apiKey: opt(id), profileId: opt(id), kind: opt(z.literal('anthropic')) });
const cloudWorkspace = shape({ slug: id, teamName: id, ownerName: id, ownerEmail: opt(id), accessCode: opt(id) });
const reviewer = shape({
  company: opt(id),
  field: opt(id),
  fieldOther: opt(id),
  uses: opt(z.array(id).max(100)),
  purpose: opt(text),
});
const profile = shape({ name: id, email: id });
const invite = shape({ name: id, email: id, role });
const newProject = shape({ name: id, description: text });
const projectPatch = shape({ name: opt(id), description: opt(text), memberIds: opt(z.array(id).max(5000)) });
const sendOptions = shape({ thinking: opt(z.enum(THINKING_ORDER)) });
const finding = shape({
  title: text,
  summary: text,
  severity: id,
  citations: z.array(shape({ evidenceId: id, page: num, quote: text })).max(1000),
  aboutEvidenceId: opt(id),
});
const factFields = {
  date: opt(id),
  until: opt(id),
  approximate: opt(flag),
  statement: opt(text),
  people: opt(z.array(id).max(1000)),
  issues: opt(z.array(id).max(1000)),
};
const factInput = shape({
  ...factFields,
  date: id,
  statement: text,
  people: z.array(id).max(1000),
  issues: z.array(id).max(1000),
  citations: z.array(shape({ evidenceId: id, page: num, quote: text })).max(1000),
});
const factPatch = shape(factFields);
const personKind = z.enum(['person', 'organization']);
const personInput = shape({
  name: id,
  kind: personKind,
  role: opt(text),
  aliases: z.array(id).max(1000),
  note: opt(text),
  citations: z.array(shape({ evidenceId: id, page: num, quote: text })).max(1000),
});
const personPatch = shape({
  name: opt(id),
  kind: opt(personKind),
  role: opt(text),
  aliases: opt(z.array(id).max(1000)),
  note: opt(text),
});
const reviewColumn = shape({
  id: opt(id),
  label: id,
  question: text,
  kind: z.enum(['text', 'yes-no', 'date', 'number']),
});
const reviewTableFields = {
  name: opt(id),
  columns: opt(z.array(reviewColumn).max(1000)),
  rows: opt(z.array(id).max(100_000)),
};
const reviewTableInput = shape({
  ...reviewTableFields,
  name: id,
  columns: z.array(reviewColumn).max(1000),
  rows: z.array(id).max(100_000),
});
const reviewTablePatch = shape(reviewTableFields);
const reviewCellInput = shape({
  answer: text,
  notStated: opt(flag),
  citations: z.array(shape({ page: num, quote: text })).max(1000),
  dropQuotes: opt(flag),
});
const frameCapture = shape({ evidenceId: id, atSeconds: num, jpeg: text });
const frameGrab = shape({
  id,
  comment: opt(text),
  notes: opt(z.array(shape({ id, x: num, y: num, text, color: opt(z.enum(HIGHLIGHT_COLORS)) })).max(1000)),
});
const annotation = shape({
  id: opt(id),
  evidenceId: id,
  page: num,
  quote: text,
  region: opt(region),
  point: opt(shape({ x: num, y: num })),
  color: z.enum(HIGHLIGHT_COLORS),
  comment: text,
  tags: opt(z.array(id).max(200)),
});
const boardItem = shape({
  id: opt(id),
  kind: z.enum(['excerpt', 'note', 'group']),
  annotationId: opt(id),
  text: opt(text),
  title: opt(id),
  color: opt(z.enum(HIGHLIGHT_COLORS)),
  x: num,
  y: num,
  w: opt(num),
  h: opt(num),
});
const boardItems = z.array(boardItem).max(5000);
const threadTarget = shape({ kind: z.enum(['annotation', 'frame']), id });
const reviewExtras = shape({
  pictures: opt(z.record(id, text)),
  places: opt(z.record(id, z.array(region).max(10_000))),
});

const ARGS: { [K in keyof Api]: z.ZodType[] } = {
  getState: [],
  openDocumentWindow: [id, id, opt(num)],
  updateWorkspace: [workspacePatch],
  saveMember: [member],
  removeMember: [id],

  saveSettings: [settingsPatch],
  saveModelProfile: [modelProfile, opt(id)],
  testModelProfile: [id],
  listEndpointModels: [endpointModels],
  removeModelProfile: [id],
  saveWorkspaceProvider: [modelProfile, opt(id)],
  removeWorkspaceProvider: [],
  acceptProviderOffer: [id],
  declineProviderOffer: [id],

  syncJoin: [id, id],
  syncJoinSso: [id],
  syncCreateCloud: [cloudWorkspace],
  listMovableProjects: [],
  setReviewer: [reviewer],
  setTheme: [z.enum(['system', 'light', 'dark'])],
  openDataFolder: [],
  planMove: [id, moveTargets],
  moveProject: [id, moveTargets, flag],
  syncSignOut: [],
  setProfile: [profile],
  finishWelcome: [],
  inviteMember: [invite],
  inviteComputer: [opt(id)],
  listComputers: [],
  notifyTyping: [id, id],
  setComputerVerified: [id, flag],
  mobileAvailable: [],
  pairMobile: [],
  pairedMobile: [],
  endMobilePairing: [],
  setAnswerFromPhone: [flag],

  connectCloud: [z.enum(['dropbox', 'onedrive', 'box'])],
  removeConnection: [id],
  listCloudFolder: [id, id.nullable(), opt(id)],

  createProject: [newProject],
  updateProject: [id, projectPatch],
  deleteProject: [id],
  addSource: [id, id, cloudEntry.nullable()],
  addLocalFolder: [id],
  removeSource: [id, id],
  planRelocateSource: [id, id, moveTarget],
  relocateSource: [id, id, moveTarget],

  listChats: [id],
  unreadPassages: [id],
  backupReader: [id],
  setBackupReader: [id, id.nullable()],
  setProjectModels: [
    id,
    z
      .object({
        model: opt(modelPick.nullable()),
        vision: opt(modelPick.nullable()),
        backup: opt(modelPick.nullable()),
        transcribeFrom: opt(z.enum(['ocr', 'pictures']).nullable()),
      })
      .strict(),
  ],
  createChat: [id, id, opt(id)],
  getChat: [id],
  sendMessage: [id, text, opt(sendOptions)],
  cancelRun: [id],
  listQueued: [id],
  liveStep: [id],
  answerHelper: [id, id, text],
  removeQueued: [id, id],
  resumeQueue: [id],
  setChatShared: [id, flag],
  renameChat: [id, z.string().max(1000)],
  setChatArchived: [id, flag],
  watchChat: [id, flag],

  listFindings: [id],
  listHighlights: [id],
  crossCheckFiles: [id, opt(shape({ readFolders: opt(flag), download: opt(flag) }))],
  lastCrossCheck: [id],
  crossCheckProgress: [id],
  setFindingStatus: [id, z.enum(['proposed', 'confirmed', 'rejected'])],
  editFinding: [
    id,
    shape({ title: opt(text), summary: opt(text), severity: opt(z.enum(['info', 'low', 'medium', 'high'])) }),
  ],
  deleteFinding: [id],
  addFinding: [id, finding],
  listFacts: [id],
  addFact: [id, factInput],
  setFactStatus: [id, z.enum(['proposed', 'confirmed', 'rejected'])],
  setFactsStatus: [id, z.array(id).max(100_000), z.enum(['proposed', 'confirmed', 'rejected'])],
  editFact: [id, factPatch],
  listReviewTables: [id],
  listReviewCells: [id],
  createReviewTable: [id, reviewTableInput],
  editReviewTable: [id, reviewTablePatch],
  deleteReviewTable: [id],
  assignRows: [id, z.array(id).max(100_000), id.nullable()],
  setCellsStatus: [id, z.array(id).max(1_000_000), z.enum(['proposed', 'confirmed', 'rejected'])],
  answerCell: [id, id, id, reviewCellInput],
  exportReviewTable: [id, z.enum(['xlsx', 'csv'])],
  listPeople: [id],
  addPerson: [id, personInput],
  setPersonStatus: [id, z.enum(['proposed', 'confirmed', 'rejected'])],
  editPerson: [id, personPatch],
  listEvidence: [id],
  verifyEvidence: [id],
  viewDocument: [id, id, opt(z.object({ messagesFrom: z.number().int().min(0).max(100_000_000).optional() }).strict())],
  unlockDocument: [id, id, z.string().min(1).max(255)],
  scanWords: [id, id, num],
  documentHints: [id, id],
  pageTables: [id, id, num],
  pageTableCsv: [id, id, num, num],
  dismissedTables: [id, id, num],
  dismissTable: [id, id, num, num],
  restoreTable: [id, id, id],
  exportPageTable: [id, id, num, num],
  keepOpen: [id, id, flag],
  freezeDocument: [id, id],
  secondCheckFinding: [id, id, opt(id)],
  listCommunications: [id],
  listMissingDocuments: [id],
  openEmailAttachment: [id, id, z.string().regex(/^\d{1,6}\.\d{1,6}$/)],
  transcribeDocument: [id, id, id, opt(from), opt(id)],
  readAgain: [id, id],
  deleteTranscript: [id, id],
  findDocumentParts: [id, id],
  splitDocument: [
    id,
    id,
    z
      .array(
        shape({
          from: z.number().int().min(1).max(1_000_000),
          to: z.number().int().min(1).max(1_000_000),
          title: z.string().min(1).max(200),
          proposedBy: opt(z.enum(['detector', 'person', 'assistant'])),
          titleReadBy: opt(z.string().max(300)),
        }),
      )
      .min(1)
      .max(2000),
  ],
  readPartLabels: [id, id, id, z.array(z.number().int().min(1).max(1_000_000)).min(1).max(600), opt(id)],
  cancelReadingLabels: [id],
  batchTranscribe: [id, id, id, from, opt(id)],
  checkBatches: [],
  cancelBatch: [id],
  dismissBatchJob: [id],
  captureFrame: [id, frameCapture],
  saveFrameGrab: [id, frameGrab],
  removeFrameGrab: [id, id],
  frameImage: [id, id],
  saveAnnotation: [id, annotation],
  listHighlightTags: [id],
  listPassageLinks: [id, opt(z.array(id).max(100_000))],
  linkPassages: [id, id, id, opt(text)],
  notePassageLink: [id, id, text],
  unlinkPassages: [id, id],
  listBoards: [id],
  createBoard: [id, id, opt(boardItems)],
  saveBoard: [id, shape({ id, name: opt(id), items: opt(boardItems) })],
  deleteBoard: [id, id],
  removeAnnotation: [id, id],
  replyToThread: [id, threadTarget, text],
  editThreadReply: [id, id, text],
  deleteThreadReply: [id, id],
  resolveThread: [id, threadTarget, flag],
  searchProject: [id, text],
  openSourceFile: [id, id, id],
  openSourceFolder: [id, id],
  searchIndexStatus: [id],
  deleteSearchIndex: [id],
  listFileIndex: [id],
  documentLinks: [id, id],
  saveFileNote: [id, id, fileNotePatch],
  saveDocumentNote: [id, id, fileNotePatch],
  addFileLink: [id, id, id, id, opt(id)],
  removeFileLink: [id, id],
  uploadFiles: [id],
  setChatModel: [id, id, opt(id)],
  listProviderModels: [],
  listAudit: [id.nullable(), num],
  refusalsByProfile: [id],
  verifyAudit: [opt(id)],
  exportProject: [id, opt(z.enum(['pdf', 'docx', 'json', 'xlsx']))],
  showExportedFile: [id],
  speechModel: [],
  meaningSearch: [],
  setMeaningSearch: [flag],
  downloadSpeechModel: [],
  transcribeSpeech: [id, id, id, opt(id)],
  cancelSpeech: [id],
  dismissSpeechJob: [id],
  exportDocumentReview: [id, id, opt(reviewExtras), opt(z.enum(['pdf', 'docx']))],
  exportChat: [id, opt(z.enum(['pdf', 'docx']))],
  exportChronology: [id, z.enum(['pdf', 'docx', 'csv'])],
  saveCopyOf: [id, id],
  saveSearchablePdf: [id, id],
  showSavedFile: [id],
};

/** Every call the screens can make. The main process registers exactly these. */
export const API_METHODS = Object.keys(ARGS) as (keyof Api)[];

/** Null when the arguments are what the method takes; otherwise what is wrong with them, for the log. */
export function apiArgsProblem(method: keyof Api, args: unknown[]): string | null {
  const want = ARGS[method];
  if (!want) return 'no such method';
  if (args.length > want.length) return `${args.length} arguments, at most ${want.length} expected`;
  for (let i = 0; i < want.length; i += 1) {
    const r = want[i].safeParse(args[i]);
    if (!r.success)
      return `argument ${i + 1}${r.error.issues[0]?.path.length ? ` (${r.error.issues[0].path.join('.')})` : ''}: ${r.error.issues[0]?.message ?? 'not accepted'}`;
  }
  return null;
}
