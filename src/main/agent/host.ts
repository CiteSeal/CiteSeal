import type { ReviewerProfile } from '../../shared/personas';
import type { AgentEvent, Chat, ImageRef, ModelProfile, Project, Thinking, ToolCall, Turn } from '../../shared/types';
import type { AuditInput, AuditLog } from '../audit';
import type { ModelImage } from '../forensics/images';
import type { ToolSpec } from '../models/types';
import type { Store } from '../store';
import { sessionLedger } from './compact';
import type { AgentTool, ToolOutput } from './tools';

/*
 * The line between the assistant's loop and the app around it.
 *
 * The loop (loop.ts) talks to the model and decides what happens next. Everything else, the store, the audit
 * log, the evidence and the tools that read it, stays with the app and is reached only through AgentHost.
 * Both sides of that line carry plain data: a TurnRequest and every argument and result of AgentHost are
 * JSON, with no functions, class instances or signals in them. That is what lets the loop move to a process
 * of its own later (a server that runs sessions in the background) by putting a transport between an
 * AgentRunner and an AgentHost, without changing either.
 */

/** Everything one message needs to be answered, as plain data. */
export interface TurnRequest {
  /** The session as it stands. The loop adds turns to its own copy and hands it back with AgentHost.saveChat. */
  chat: Chat;
  project: Project;
  profile: ModelProfile;
  /** The tools the model is offered; AgentHost.runTool runs them. */
  tools: ToolSpec[];
  userText: string;
  memberId: string;
  /** Ask the model for a better name for a new review than the one made from its first message. */
  nameWithModel?: boolean;
  /** The thinking level the reviewer chose for this message. */
  thinking?: Thinking;
  /** Who is reviewing: their field and how they use the app. */
  reviewer?: ReviewerProfile;
  /** The computer the review runs on, recorded with every model call. */
  client?: { ip: string[]; host: string; publicIp?: string | null; serverSeenIp?: string };
  /** Context sizes learned from earlier overflows, by model (settings.contextModels). */
  contextModels?: Record<string, number>;
  /** The titles of the project's other sessions, so a new one is not named the same. */
  otherTitles: string[];
  /**
   * The project's backup reader on this computer: a helper on this profile reads what the session's model's
   * provider refuses for its content. Absent: a refused passage is left out and listed as not read.
   */
  backup?: ModelProfile;
}

/** What the loop asks of the app. Every argument and result is plain data. */
export interface AgentHost {
  /** Progress for the reviewer's screen. */
  emit(event: AgentEvent): void;
  /** Keep the session as the loop now has it. */
  saveChat(chat: Chat): void | Promise<void>;
  /** Write an entry to the project's audit log. Entries are written in the order they are sent. */
  audit(entry: AuditInput): void | Promise<void>;
  /** Run one tool the model called. Throws, with a message for the model, when the tool fails. */
  runTool(call: ToolCall): Promise<ToolOutput>;
  /** A picture a tool result refers to, so it can be shown to the model. Absent: pictures are described in words. */
  loadImage?(ref: ImageRef): Promise<ModelImage>;
  /** The app's own record of what the session has read and recorded, kept with a summary (compact.ts). */
  ledger(turns: Turn[]): string | Promise<string>;
  /**
   * Shows a helper's question to the reviewer and resolves to their reply. Absent: no one can be asked, and the
   * helper decides for itself. It may never settle; the loop stops waiting when the answer is stopped.
   */
  askReviewer?(q: { id: string; chatId: string; title: string; question: string }): Promise<string>;
}

/** A message being answered. */
export interface RunHandle {
  /** Settles when the answer has ended: finished, stopped or failed. */
  done: Promise<void>;
  /**
   * Stop the answer. The loop finishes the step it is on and records that it was stopped. `reason`, in a sentence,
   * says why, for whatever was under way to say so (a helper's report).
   */
  cancel(reason?: string): void;
}

/** Where messages are answered. Today in this process; later, possibly, in a server of its own. */
export interface AgentRunner {
  start(req: TurnRequest, host: AgentHost): RunHandle;
}

/** The host for a loop running in this process: the app's own store, audit log and tools. */
export function localHost(args: {
  store: Store;
  audit: AuditLog;
  tools: AgentTool[];
  emit(event: AgentEvent): void;
  loadImage?(ref: ImageRef): Promise<ModelImage>;
  askReviewer?: AgentHost['askReviewer'];
  chatId: string;
}): AgentHost {
  const { store, audit, tools, emit, loadImage, chatId, askReviewer } = args;
  const byName = new Map(tools.map((t) => [t.spec.name, t]));
  return {
    emit,
    ...(askReviewer ? { askReviewer } : {}),
    saveChat: (chat) => store.saveChat(chat),
    audit: (entry) => void audit.append(entry),
    runTool: async (call) => {
      const tool = byName.get(call.name);
      if (!tool) throw new Error(`Unknown tool "${call.name}".`);
      return tool.run(call.input);
    },
    ...(loadImage ? { loadImage } : {}),
    ledger: (turns) => sessionLedger(turns, chatId, store.db),
  };
}
