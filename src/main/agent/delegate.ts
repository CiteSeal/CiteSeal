import { z } from 'zod';
import {
  ASK_TOOL,
  DELEGATE_TOOL,
  type DelegatedRun,
  HELPER_ASK_TOOL,
  type HelperStatus,
  type HelperStep,
  type ToolCall,
  type ToolResult,
  type Turn,
} from '../../shared/types';
import { describeModelError, type InputRefusedError, isInputRefused } from '../models';
import type { ModelResponse, ModelTurn, ToolSpec } from '../models/types';
import { newId, now } from '../util';
import { callFor, takeBackupReading, withholdOneResult } from './withhold';

/*
 * Delegated tasks. The assistant can hand a self-contained piece of a large job (read these forty contracts and
 * list every termination clause) to a helper: a fresh run of the same model, with the same tools and the same
 * audit log, that starts from nothing but the brief. The helper works until it is done and answers with a report.
 * Only that report goes back into the session the model sees; the helper's own steps are kept on the tool result
 * (ToolResult.delegated), where the reviewer, the audit log and search_conversation can reach every one of them.
 */

/**
 * How many steps (model calls) a helper takes before it stops to ask the reviewer whether to go on: as many again
 * each time they say yes. Asked of no one (no reviewer to ask, or the session stopped), it writes its report.
 */
export const DELEGATE_MAX_CALLS = 200;
/** How many helpers work at once. Tasks handed over beyond these wait their turn and start as one finishes. */
export const DELEGATE_MAX_PARALLEL = 4;
/** How many questions one helper may ask. Past that it decides for itself. */
export const HELPER_MAX_QUESTIONS = 3;

const askInput = z.object({
  question: z
    .string()
    .min(1)
    .max(2_000)
    .describe(
      'One question, with what you found that raises it and the choices you see, so it can be answered without your notes.',
    ),
});

/** The tool a helper asks the assistant that started it a question with. */
export const HELPER_ASK_SPEC: ToolSpec = (() => {
  const { $schema: _drop, ...inputSchema } = z.toJSONSchema(askInput) as Record<string, unknown>;
  return {
    name: HELPER_ASK_TOOL,
    description:
      'Ask the assistant that gave you this task a question, when the brief leaves open something that changes what ' +
      'you do and a narrower reading would not do: which of two documents is meant, whether something is in scope. ' +
      'The assistant answers from what it knows of the session and passes to the reviewer what only they can answer; ' +
      `the answer comes back as this tool's result. You may ask ${HELPER_MAX_QUESTIONS} times in all. Do not ask for permission to go on.`,
    inputSchema,
  };
})();

const input = z.object({
  title: z.string().min(1).max(120).describe('A few words naming the task, shown to the reviewer.'),
  task: z
    .string()
    .min(1)
    .max(20_000)
    .describe(
      'The complete brief. The helper knows nothing of this session: give it the goal, the files or folders (by source_id and file or evidence ids), what the reviewer has told you that bears on it, what to leave out, and what its report must contain.',
    ),
});

export const DELEGATE_SPEC: ToolSpec = (() => {
  const { $schema: _drop, ...inputSchema } = z.toJSONSchema(input) as Record<string, unknown>;
  return {
    name: DELEGATE_TOOL,
    description:
      'Hand a self-contained piece of a large job to a helper, which does it with the same tools and reports back. ' +
      'Use it for work that would fill this session with reading you do not need to keep in front of you: going ' +
      'through many files, a long document section by section, a cross-check of one set of documents. Call it ' +
      'several times in one step to have several helpers work at the same time, on parts that do not depend on each ' +
      `other. ${DELEGATE_MAX_PARALLEL} work at once; any more wait their turn and start as one finishes, so hand ` +
      'over every part in the same step rather than in batches. The helper starts from nothing but your brief, so settle scope with the reviewer first; if the brief ' +
      'leaves something open, the helper may ask, and you will be asked to answer it. You get back only its report: findings it recorded, what it established with ' +
      'document names and pages, ids you will need, and what it could not do. Its every step is in the audit log, ' +
      'and search_conversation finds what it read and said, word for word. Before quoting a page it reported, ' +
      'read the page yourself.',
    inputSchema,
  };
})();

/** Added to the session's instructions for a helper. At the end, so the shared prefix stays cacheable. */
export const DELEGATE_INSTRUCTIONS = `

You are now working as a helper on one task delegated by the assistant of this session, not with the reviewer. The first message is your brief.
- You cannot ask the reviewer directly. Where the brief leaves a choice open, take the narrower reading and say so in your report; only when that would not do, ask the assistant with ${HELPER_ASK_TOOL}.
- Work through the task with the tools, to the standards above. Record findings and highlights yourself where the brief calls for them. If you find an entry you proposed is wrong, correct or withdraw it yourself (amend_chronology_event, amend_person, withdraw_entry) and say so in your report.
- When you are done, your last message is your report, and it is all the assistant will see of your work. Put in it only what it needs: what you established, each point with document name, page and evidence id; findings you recorded, by title; ids it will need; what you could not read or did not get to. Do not narrate your steps.`;

/**
 * File, folder and document names from what a tool returned, by the ids the model is given for them: a listing's
 * entries, a search's matches, an opened document's head. So a step can be shown by what it is about before it runs.
 */
export function harvestNames(content: string, into: Map<string, string>): void {
  let data: unknown;
  try {
    data = JSON.parse(content);
  } catch {
    try {
      data = JSON.parse(content.split('\n')[0]);
    } catch {
      return;
    }
  }
  const walk = (v: unknown, depth: number): void => {
    if (depth > 4 || !v || typeof v !== 'object') return;
    if (Array.isArray(v)) {
      for (const x of v) walk(x, depth + 1);
      return;
    }
    const o = v as Record<string, unknown>;
    const name =
      typeof o.name === 'string'
        ? o.name
        : typeof o.path === 'string'
          ? (o.path.split('/').filter(Boolean).pop() ?? o.path)
          : '';
    if (name)
      for (const key of ['id', 'file_id', 'folder_id', 'evidence_id'])
        if (typeof o[key] === 'string' && o[key]) into.set(o[key], name);
    for (const x of Object.values(o)) walk(x, depth + 1);
  };
  walk(data, 0);
}

/** The file, folder or document a call is about, by name where one is known, else '' (the screen shows the id). */
export function aboutOf(call: ToolCall, names: Map<string, string>): string {
  const i = (call.input ?? {}) as Record<string, unknown>;
  for (const key of ['evidence_id', 'file_id', 'folder_id']) {
    const id = i[key];
    if (typeof id === 'string' && names.has(id)) return names.get(id)!;
  }
  return '';
}

/** A wait in words: "40 seconds", "3 minutes", "1 hour 12 minutes". */
export function waitedFor(ms: number): string {
  const secs = Math.max(0, Math.round(ms / 1000));
  if (secs < 90) return `${secs} second${secs === 1 ? '' : 's'}`;
  const mins = Math.round(secs / 60);
  if (mins < 90) return `${mins} minutes`;
  const h = Math.floor(mins / 60);
  return `${h} hour${h === 1 ? '' : 's'} ${mins % 60} minutes`;
}

/** The model calls and tool runs a helper needs, provided by the loop so they are audited like the session's own. */
export interface DelegateDeps {
  callModel(turns: ModelTurn[], tools: ToolSpec[], runId: string): Promise<ModelResponse>;
  runTool(call: ToolCall, runId: string): Promise<ToolResult>;
  /** The tools the session's model is offered; a helper gets these without delegating or asking. */
  tools: ToolSpec[];
  signal: AbortSignal;
  memberId: string;
  profileId: string;
  /** Names already known by id, from the session's own steps: the helper is often given ids the assistant listed. */
  names?: Map<string, string>;
  /**
   * The project's backup reader: reads, as a helper on its own model, a result this helper's provider refused, for
   * the task given; its report takes the place of what was refused. Absent: the result is left out.
   */
  readRefused?(
    call: ToolCall,
    withheld: NonNullable<ToolResult['withheld']>,
    request: string,
  ): Promise<{ reader: string; report: string; run?: DelegatedRun }>;
  /** Where the helper is, for the reviewer's screen. */
  progress(status: Omit<HelperStatus, 'callId' | 'title'>): void;
  /** Puts the helper's question to the assistant, and to the reviewer if need be. Resolves to the answer. */
  ask(question: string, run: DelegatedRun): Promise<string>;
  /**
   * At each step limit: asks the reviewer whether the helper may take as many steps again. False (or absent) when it
   * should stop and report.
   */
  askToGoOn?(run: DelegatedRun, steps: number): Promise<boolean>;
  started(run: DelegatedRun): void | Promise<void>;
  ended(run: DelegatedRun, report: string): void | Promise<void>;
}

/** Runs one delegated task to its report. The run's history is returned with it whatever the outcome. */
export async function runDelegated(
  raw: unknown,
  deps: DelegateDeps,
): Promise<{ report: string; isError: boolean; run?: DelegatedRun }> {
  const parsed = input.safeParse(raw);
  if (!parsed.success) {
    return { report: `Invalid input for ${DELEGATE_TOOL}: ${z.prettifyError(parsed.error)}`, isError: true };
  }
  const { title, task } = parsed.data;
  const tools = [...deps.tools.filter((t) => t.name !== DELEGATE_TOOL && t.name !== ASK_TOOL), HELPER_ASK_SPEC];
  let asked = 0;
  let steps = 0;
  /** What it has done so far, for the reviewer to follow: each call, and the start of what it returned. */
  const taken: HelperStep[] = [];
  const names = new Map(deps.names);
  const about = (c: ToolCall) => {
    const a = aboutOf(c, names);
    return a ? { about: a } : {};
  };
  const tell = (doing: ToolCall | null) => deps.progress({ steps, doing, taken: [...taken] });
  /** Enough of a result to say what happened: its first line (a tool's summary) and a little of the rest. */
  const brief = (content: string) => {
    const line = content.indexOf('\n');
    const keep = line >= 0 && line <= 4000 ? line + 300 : 1500;
    return content.length > keep ? `${content.slice(0, keep)}…` : content;
  };
  /** A question the helper asked: answered by the assistant or the reviewer, or refused past the limit. */
  const askFor = async (c: ToolCall): Promise<ToolResult> => {
    const q = askInput.safeParse(c.input);
    if (!q.success)
      return { id: c.id, name: c.name, content: `Invalid input: ${z.prettifyError(q.error)}`, isError: true };
    if (asked >= HELPER_MAX_QUESTIONS)
      return {
        id: c.id,
        name: c.name,
        content: `You have asked ${HELPER_MAX_QUESTIONS} questions. Decide for yourself, and say in your report what you decided.`,
        isError: true,
      };
    asked++;
    return { id: c.id, name: c.name, content: await deps.ask(q.data.question, run), isError: false };
  };
  const turns: Turn[] = [{ role: 'user', text: task, by: deps.memberId, at: now() }];
  const run: DelegatedRun = {
    id: newId('dlg'),
    title,
    task,
    turns,
    startedAt: now(),
    endedAt: '',
    outcome: 'done',
  };
  await deps.started(run);

  const finish = async (outcome: DelegatedRun['outcome'], report: string, isError = false) => {
    run.outcome = outcome;
    run.endedAt = now();
    await deps.ended(run, report);
    return { report, isError, run };
  };
  const answer = (res: ModelResponse) =>
    turns.push({
      role: 'assistant',
      text: res.text,
      toolCalls: res.toolCalls,
      profileId: deps.profileId,
      model: res.servedModel,
      at: now(),
      ...(res.reasoning ? { reasoning: res.reasoning } : {}),
      ...(res.usage?.contextTokens ? { contextTokens: res.usage.contextTokens } : {}),
    });

  /** Why the provider last refused the helper's text, when it did. */
  let refusal: InputRefusedError | null = null;
  /** What the helper was doing when it ended, for its report: the step it was on, and since when it had waited. */
  let asking = { step: 1, since: Date.now() };
  /**
   * One model call. When the provider refuses what it was sent for its content, the results it was given since its
   * last answer are taken out one at a time, and the call made again, so the helper goes on without them. Null when
   * nothing is left to take out: what was refused is the brief itself.
   */
  const callModel = async (): Promise<ModelResponse | null> => {
    for (;;) {
      try {
        asking = { step: steps + 1, since: Date.now() };
        return await deps.callModel(turns as ModelTurn[], tools, run.id);
      } catch (err) {
        if (!isInputRefused(err)) throw err;
        refusal = err;
        const out = withholdOneResult(turns, err);
        if (!out) return null;
        const step = taken.find((t) => t.call.id === out.id);
        if (step) step.result = { content: out.content, isError: true, withheld: out.withheld };
        tell(null);
        // The project's backup reader reads it instead, for this helper's task.
        const call = callFor(turns, out.id);
        if (deps.readRefused && call && out.withheld) {
          const read = await deps.readRefused(call, out.withheld, task);
          const done = takeBackupReading(turns, out.id, read.reader, read.report, read.run);
          if (step && done) step.result = { content: brief(done.content), isError: false, withheld: done.withheld };
          tell(null);
        }
      }
    }
  };
  const refused = () =>
    finish(
      'refused',
      `The helper could not go on: ${describeModelError(refusal)} The refused text is in its brief or in what it had ` +
        'already read, so a helper on this model given the same brief is refused too. Tell the reviewer which ' +
        'documents were not read and that another model is needed to read them. Do not hand the same task to ' +
        'another helper on this model, reworded or not: the filter reads the documents, not the brief.',
      true,
    );

  try {
    for (let call = 0; ; call++) {
      // At each limit the reviewer says whether it goes on; no is a report on what was done.
      if (call > 0 && call % DELEGATE_MAX_CALLS === 0) {
        tell(null);
        const goOn = deps.askToGoOn ? await deps.askToGoOn(run, steps) : false;
        if (!goOn) break;
      }
      if (deps.signal.aborted)
        return finish('stopped', 'The reviewer stopped the assistant before the helper finished.', true);
      tell(null);
      const res = await callModel();
      if (!res) return refused();
      answer(res);
      steps++;
      for (const c of res.toolCalls) taken.push({ call: c, at: now(), ...about(c) });
      if (res.stop === 'refusal') return finish('failed', 'The helper declined the task.', true);
      if (res.toolCalls.length === 0)
        return finish('done', res.text.trim() || 'The helper finished without writing a report.');
      const results: ToolResult[] = [];
      for (const c of res.toolCalls) {
        const step = taken.find((t) => t.call.id === c.id)!;
        step.at = now();
        results.push(
          res.stop === 'max_tokens'
            ? {
                id: c.id,
                name: c.name,
                content: 'The response hit the output limit before this tool call was complete. Issue it again.',
                isError: true,
              }
            : !tools.some((t) => t.name === c.name)
              ? { id: c.id, name: c.name, content: `The tool "${c.name}" is not available to a helper.`, isError: true }
              : c.name === HELPER_ASK_TOOL
                ? await askFor(c)
                : (tell(c), await deps.runTool(c, run.id)),
        );
        const r = results[results.length - 1];
        step.result = { content: brief(r.content), isError: !!r.isError };
        if (!r.isError) {
          harvestNames(r.content, names);
          // What the result itself names it: a folder's path, an opened document's name.
          const head = (() => {
            try {
              return JSON.parse(r.content.split('\n')[0]) as Record<string, unknown>;
            } catch {
              try {
                return JSON.parse(r.content) as Record<string, unknown>;
              } catch {
                return null;
              }
            }
          })();
          const named =
            typeof head?.name === 'string'
              ? head.name
              : typeof head?.folder === 'string'
                ? head.folder
                : aboutOf(c, names);
          if (named) step.about = named;
        }
        // Later steps may be about what this one listed.
        for (const t of taken) if (!t.result && !t.about) Object.assign(t, about(t.call));
        step.done = now();
        tell(null);
      }
      turns.push({ role: 'tool', results });
    }
    // Out of steps: one last call for a report on what was done. The note rides on the last result, as two
    // messages in a row from the same side are refused by some models.
    const last = turns[turns.length - 1] as Extract<Turn, { role: 'tool' }>;
    const note = last.results[last.results.length - 1];
    note.content += `\n\n[From the application.] You have used ${steps} steps, and are to stop here. Call no more tools: write your report now, with what you established and what is left undone.`;
    const res = await callModel();
    if (!res) return refused();
    answer(res);
    return finish(
      'limit',
      `${res.text.trim() || 'The helper wrote no report.'}\n\n[The helper reached its step limit; the task may be incomplete.]`,
    );
  } catch (err) {
    // Where it was: the step and how long it had waited for the model, and what it had done so far.
    const waited = waitedFor(Date.now() - asking.since);
    const doing = `It was waiting ${waited} for the model's answer to step ${asking.step}`;
    const sofar = steps > 0 ? `, after ${steps} step${steps === 1 ? '' : 's'}` : '';
    const kept = steps > 0 ? ' What it recorded before then (chronology entries, findings, highlights) is kept.' : '';
    // Stopped while a model call was under way: the call ends with an abort error, not a failure.
    if (deps.signal.aborted) {
      const why = typeof deps.signal.reason === 'string' ? deps.signal.reason : 'The reviewer stopped the assistant.';
      return finish('stopped', `${why} ${doing}${sofar}.${kept}`, true);
    }
    return finish('failed', `The helper failed: ${describeModelError(err)}\n\n${doing}${sofar}.${kept}`, true);
  }
}
