import { z } from 'zod';
import {
  ASK_TOOL,
  DELEGATE_TOOL,
  type DelegatedRun,
  type ToolCall,
  type ToolResult,
  type Turn,
} from '../../shared/types';
import type { ModelResponse, ModelTurn, ToolSpec } from '../models/types';
import { newId, now } from '../util';

/*
 * Delegated tasks. The assistant can hand a self-contained piece of a large job (read these forty contracts and
 * list every termination clause) to a helper: a fresh run of the same model, with the same tools and the same
 * audit log, that starts from nothing but the brief. The helper works until it is done and answers with a report.
 * Only that report goes back into the session the model sees; the helper's own steps are kept on the tool result
 * (ToolResult.delegated), where the reviewer, the audit log and search_conversation can reach every one of them.
 */

/** A helper's own step limit. It is smaller than a session's: a task that needs more should be split. */
export const DELEGATE_MAX_CALLS = 40;
/** How many helpers one step of the assistant may start at once. The rest are refused, with a reason. */
export const DELEGATE_MAX_PARALLEL = 4;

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
      'other. The helper starts from nothing but your brief and cannot ask the reviewer anything, so settle scope ' +
      'with the reviewer first. You get back only its report: findings it recorded, what it established with ' +
      'document names and pages, ids you will need, and what it could not do. Its every step is in the audit log, ' +
      'and search_conversation finds what it read and said, word for word. Before quoting a page it reported, ' +
      'read the page yourself.',
    inputSchema,
  };
})();

/** Added to the session's instructions for a helper. At the end, so the shared prefix stays cacheable. */
export const DELEGATE_INSTRUCTIONS = `

You are now working as a helper on one task delegated by the assistant of this session, not with the reviewer. The first message is your brief.
- No one can answer questions: the tool for asking the reviewer is not available. Where the brief leaves a choice open, take the narrower reading and say so in your report.
- Work through the task with the tools, to the standards above. Record findings and highlights yourself where the brief calls for them.
- When you are done, your last message is your report, and it is all the assistant will see of your work. Put in it only what it needs: what you established, each point with document name, page and evidence id; findings you recorded, by title; ids it will need; what you could not read or did not get to. Do not narrate your steps.`;

/** The model calls and tool runs a helper needs, provided by the loop so they are audited like the session's own. */
export interface DelegateDeps {
  callModel(turns: ModelTurn[], tools: ToolSpec[], runId: string): Promise<ModelResponse>;
  runTool(call: ToolCall, runId: string): Promise<ToolResult>;
  /** The tools the session's model is offered; a helper gets these without delegating or asking. */
  tools: ToolSpec[];
  signal: AbortSignal;
  memberId: string;
  profileId: string;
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
  const tools = deps.tools.filter((t) => t.name !== DELEGATE_TOOL && t.name !== ASK_TOOL);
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

  try {
    for (let call = 0; call < DELEGATE_MAX_CALLS; call++) {
      if (deps.signal.aborted)
        return finish('stopped', 'The reviewer stopped the assistant before the helper finished.', true);
      const res = await deps.callModel(turns as ModelTurn[], tools, run.id);
      answer(res);
      if (res.stop === 'refusal') return finish('failed', 'The helper declined the task.', true);
      if (res.toolCalls.length === 0)
        return finish('done', res.text.trim() || 'The helper finished without writing a report.');
      const results: ToolResult[] = [];
      for (const c of res.toolCalls) {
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
              : await deps.runTool(c, run.id),
        );
      }
      turns.push({ role: 'tool', results });
    }
    // Out of steps: one last call for a report on what was done. The note rides on the last result, as two
    // messages in a row from the same side are refused by some models.
    const last = turns[turns.length - 1] as Extract<Turn, { role: 'tool' }>;
    const note = last.results[last.results.length - 1];
    note.content += `\n\n[From the application.] You have used your ${DELEGATE_MAX_CALLS} steps. Call no more tools: write your report now, with what you established and what is left undone.`;
    const res = await deps.callModel(turns as ModelTurn[], tools, run.id);
    answer(res);
    return finish(
      'limit',
      `${res.text.trim() || 'The helper wrote no report.'}\n\n[The helper reached its step limit; the task may be incomplete.]`,
    );
  } catch (err) {
    return finish('failed', `The helper failed: ${(err as Error).message}`, true);
  }
}
