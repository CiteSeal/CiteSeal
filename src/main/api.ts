import {
  type AgentEvent,
  type Api,
  API_READS,
  type Connection,
  type ModelProfile,
  type StateChange,
  type Theme,
} from '../shared/types';
import type { AuditLog } from './audit';
import type { Connector } from './connectors';
import type { DerivedStore } from './connectors/derived';
import type { EvidenceStore } from './evidence';
import type { ModelProvider } from './models';
import type { PrepareImage } from './forensics/images';
import type { SpeechRecogniser } from './forensics/speech';
import type { Fetch } from './speechModel';
import type { Freezer } from './forensics/freeze';
import type { OcrWords } from './forensics/ocr';
import type { BatchClient } from './models/batch';
import type { BuiltInCloud } from './oauth';
import type { SecretStore } from './secrets';
import type { Store } from './store';
import type { PageFetcher } from './policyPages';
import type { SyncClient } from './sync';
import { createContext } from './api/context';
import { workspaceMethods } from './api/workspace';
import { teamMethods } from './api/team';
import { projectMethods } from './api/projects';
import { documentMethods } from './api/documents';
import { transcriptionMethods } from './api/transcription';
import { chatMethods } from './api/chats';
import { findingMethods } from './api/findings';
import { factMethods } from './api/facts';
import { peopleMethods } from './api/people';
import { exportMethods } from './api/exports';

// The composition root of the API the app's screens call. The helpers and state the methods share are
// built in api/context.ts; the methods themselves, grouped by subject, are in the other files of api/.
export { clientInfo } from './api/context';

export interface ApiDeps {
  /** Cross-check a project in the background when a folder is added to it. On unless set to false. */
  crossCheckOnAdd?: boolean;
  store: Store;
  secrets: SecretStore;
  audit: AuditLog;
  evidence: EvidenceStore;
  openUrl(url: string): Promise<void>;
  /** Reads a scan word by word with positions, for the selectable text over scanned pages. */
  ocrWords?: OcrWords;
  /** Opens the app's document viewer in a new window. Absent in tests. */
  openWindow?(query: Record<string, string>): void;
  emit(event: AgentEvent): void;
  /** Tell the person about something a teammate did. Absent where there is nothing to show it (tests). */
  notify?(news: { title: string; body: string }): void;
  /** What the screen shows may be out of date: a teammate changed something. */
  changed?(change?: StateChange): void;
  /** Gives the review screen an address to play a file on this computer from. Absent where there is no player (tests). */
  media?(file: string, name: string): string;
  /**
   * How a screen that lists shared things gets teammates' changes. "wait" (the default) fetches
   * them from the server first. "background" shows what this computer already has at once, fetches
   * behind it, and calls `changed` if anything turned out to be new; the app uses this, because a
   * server far away would otherwise put a second or two in front of every screen.
   */
  refresh?: 'wait' | 'background';
  /** Ask the user where to save; null when canceled. */
  chooseSavePath(defaultName: string): Promise<string | null>;
  /** Shows a file in the system's file manager. Absent in tests. */
  showInFolder?(file: string): void;
  /** Opens a folder in the system's file manager. Absent in tests. */
  openFolder?(folder: string): void;
  /** Shows the app light, dark, or as the system is set. Absent in tests. */
  setTheme?(theme: Theme): void;
  /** Asks the person to pick a folder on this computer. Null when they cancel. */
  chooseFolder?(): Promise<string | null>;
  /** Prints a page to PDF, for frozen copies and the review report. Absent where there is no print engine (tests). */
  freeze?: Freezer;
  /** Fetches a provider's published policy page for the report. Defaults to a plain web request; replaced in tests. */
  fetchPage?: PageFetcher;
  /** Asks the person to pick files on this computer. Empty when they cancel. */
  chooseFiles?(): Promise<string[]>;
  /** Injected in tests; defaults to a client for the server named in settings. */
  sync?: SyncClient;
  /** Test seams: stand-ins for a cloud drive and for a model endpoint. */
  connectorFor?(connection: Connection): Connector;
  /** Replaces where derived copies are saved for a cloud connection; tests use it. */
  derivedStoreFor?(connection: Connection): DerivedStore | null;
  modelProviderFor?(profile: ModelProfile): ModelProvider;
  /** Tests: a stand-in for the provider's batch service. */
  batchClientFor?(profile: ModelProfile): BatchClient | null;
  /** How often waiting batches are checked, in milliseconds. 0 checks only when asked. Default two minutes. */
  batchPollMs?: number;
  /** Set with connectorFor when the stand-in drive is the development demo folder, so the UI can say so. */
  demoDrive?: boolean;
  /** Looks up this computer's public internet address. Defaults to the configured lookup service. */
  publicIp?(): Promise<string | null>;
  /** Overrides how this computer's addresses are read. For tests. */
  clientInfo?(): { ip: string[]; host: string };
  /**
   * Writes out speech on this computer, with the folder its model is kept in. `fetch` downloads the
   * model the first time. Absent where there is no recognizer (most tests).
   */
  speech?: { recognise: SpeechRecogniser; modelDir: string; fetch?: Fetch };
  /** Where the model built into the app is kept (localModel.ts). Absent where it cannot be downloaded or run. */
  localModel?: { dir: string; fetch?: Fetch };
  /** Shrinks and re-encodes a picture before it is shown to a model. */
  prepareImage?: PrepareImage;
  /** App registrations that come with the build. Defaults to the ones this build was made with. */
  builtInCloud?: BuiltInCloud;
}

export function createApi(deps: ApiDeps): Api {
  const ctx = createContext(deps);
  const api: Api = {
    ...workspaceMethods(ctx),
    ...teamMethods(ctx),
    ...projectMethods(ctx),
    ...documentMethods(ctx),
    ...transcriptionMethods(ctx),
    ...chatMethods(ctx),
    ...findingMethods(ctx),
    ...factMethods(ctx),
    ...peopleMethods(ctx),
    ...exportMethods(ctx),
  };
  ctx.api = api;
  // Whatever this computer changes may change what the server holds, so the next screen fetches before
  // it shows anything, however recently the last fetch was. Calls that only read do not.
  for (const name of Object.keys(api) as (keyof Api)[]) {
    if (API_READS.has(name)) continue;
    const run = api[name] as (...args: unknown[]) => Promise<unknown>;
    (api as unknown as Record<string, unknown>)[name] = async (...args: unknown[]) => {
      try {
        return await run(...args);
      } finally {
        ctx.state.acted = true;
      }
    };
  }
  return api;
}
