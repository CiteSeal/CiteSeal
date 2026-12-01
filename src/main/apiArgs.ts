import { z } from 'zod';
import type { Api } from '../shared/types';

/**
 * What each call from a screen may carry, checked in the main process before the call runs. The
 * screens are the app's own code, but they also draw documents and model output, so the main
 * process does not take their word for the shape of a request: the number of arguments and the
 * type of every id, flag and number are checked here. Objects are checked to be plain objects;
 * their fields are read, one by one, by the method they go to.
 */

/** An id, a reference, an address or a short name. */
const id = z.string().max(4000);
/** Text a person typed or selected, or a picture as base64. */
const text = z.string().max(40_000_000);
const flag = z.boolean();
const num = z.number().finite();
const obj = z.record(z.string(), z.unknown()).refine((v) => Object.getPrototypeOf(v) === Object.prototype, 'not a plain object');
const from = z.enum(['pictures', 'ocr']);
const opt = <T extends z.ZodType>(t: T) => t.optional();

const ARGS: { [K in keyof Api]: z.ZodType[] } = {
  getState: [],
  openDocumentWindow: [id, id, opt(num)],
  updateWorkspace: [obj],
  saveMember: [obj],
  removeMember: [id],

  saveSettings: [obj],
  saveModelProfile: [obj, opt(id)],
  testModelProfile: [id],
  listEndpointModels: [obj],
  removeModelProfile: [id],

  syncJoin: [id, id],
  syncJoinSso: [id],
  syncCreateCloud: [obj],
  listMovableProjects: [],
  setReviewer: [obj],
  planMove: [id, obj],
  moveProject: [id, obj, flag],
  syncSignOut: [],
  setProfile: [obj],
  finishWelcome: [],
  inviteMember: [obj],
  inviteComputer: [opt(id)],
  listComputers: [],
  notifyTyping: [id, id],
  setComputerVerified: [id, flag],

  connectCloud: [z.enum(['dropbox', 'onedrive', 'box'])],
  removeConnection: [id],
  listCloudFolder: [id, id.nullable(), opt(id)],

  createProject: [obj],
  updateProject: [id, obj],
  deleteProject: [id],
  addSource: [id, id, obj.nullable()],
  addLocalFolder: [id],
  removeSource: [id, id],

  listChats: [id],
  createChat: [id, id, opt(id)],
  getChat: [id],
  sendMessage: [id, text, opt(obj)],
  cancelRun: [id],
  listQueued: [id],
  removeQueued: [id, id],
  resumeQueue: [id],
  setChatShared: [id, flag],
  watchChat: [id, flag],

  listFindings: [id],
  listHighlights: [id],
  crossCheckFiles: [id],
  lastCrossCheck: [id],
  crossCheckProgress: [id],
  setFindingStatus: [id, z.enum(['proposed', 'confirmed', 'rejected'])],
  addFinding: [id, obj],
  listEvidence: [id],
  verifyEvidence: [id],
  viewDocument: [id, id],
  scanWords: [id, id, num],
  keepOpen: [id, id, flag],
  freezeDocument: [id, id],
  transcribeDocument: [id, id, id, opt(from)],
  batchTranscribe: [id, id, id, from],
  checkBatches: [],
  cancelBatch: [id],
  dismissBatchJob: [id],
  captureFrame: [id, obj],
  saveFrameGrab: [id, obj],
  removeFrameGrab: [id, id],
  frameImage: [id, id],
  saveAnnotation: [id, obj],
  removeAnnotation: [id, id],
  searchProject: [id, text],
  openSourceFile: [id, id, id],
  openSourceFolder: [id, id],
  searchIndexStatus: [id],
  deleteSearchIndex: [id],
  listFileIndex: [id],
  saveFileNote: [id, id, obj],
  saveDocumentNote: [id, id, obj],
  removeFileLink: [id, id],
  uploadFiles: [id],
  setChatModel: [id, id, opt(id)],
  listProviderModels: [],
  listAudit: [id.nullable(), num],
  verifyAudit: [],
  exportProject: [id, opt(z.enum(['pdf', 'json']))],
  showExportedFile: [id],
  speechModel: [],
  downloadSpeechModel: [],
  transcribeSpeech: [id, id, id, opt(id)],
  cancelSpeech: [id],
  dismissSpeechJob: [id],
  exportDocumentReview: [id, id, opt(obj)],
  exportChat: [id],
  saveCopyOf: [id, id],
  showSavedFile: [id],
};

/** Null when the arguments are what the method takes; otherwise what is wrong with them, for the log. */
export function apiArgsProblem(method: keyof Api, args: unknown[]): string | null {
  const want = ARGS[method];
  if (!want) return 'no such method';
  if (args.length > want.length) return `${args.length} arguments, at most ${want.length} expected`;
  for (let i = 0; i < want.length; i += 1) {
    const r = want[i].safeParse(args[i]);
    if (!r.success) return `argument ${i + 1}: ${r.error.issues[0]?.message ?? 'not accepted'}`;
  }
  return null;
}
