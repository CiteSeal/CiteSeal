import { factWhen } from './chronology';
import { pagesInWords, plural, shortHash } from './text';
import type { AuditEntry } from './types';

/**
 * Plain-English descriptions of audit entries, worked out from the entry alone (plus names looked up
 * from ids). No model is involved: the same entry always reads the same, so a description can be
 * checked against the JSON it was made from. The JSON stays the record; this is a reading aid.
 */

export interface AuditNames {
  /** A document's file name, from its evidence id. */
  evidence(id: string): string | undefined;
  /** A person's name, from their member id. */
  member(id: string): string | undefined;
}

type D = Record<string, unknown>;

/** A who's who entry's fields as a sentence names them. */
const PERSON_FIELD: Record<string, string> = {
  name: 'name',
  kind: 'kind',
  role: 'role',
  aliases: 'other names',
  note: 'note',
};

/** A fact's fields as a sentence names them. */
const FACT_FIELD: Record<string, string> = {
  date: 'date',
  until: 'end date',
  approximate: 'whether the date is approximate',
  statement: 'statement',
  people: 'people',
  issues: 'issues',
};

const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const q = (s: string) => `“${s}”`;
const short = (s: string, max = 80) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
const hash = (v: unknown) => {
  const s = str(v);
  return s ? shortHash(s) : 'unknown';
};

function bytes(n: number | undefined): string {
  if (n === undefined) return 'an unknown size';
  if (n < 1024) return `${n} bytes`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function series(items: string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** Who did it, as a sentence subject. */
export function auditActor(actor: string, names: AuditNames): string {
  if (actor === 'system') return 'The app';
  if (actor.startsWith('agent:')) return `The AI assistant (for ${names.member(actor.slice(6)) ?? 'unknown'})`;
  return names.member(actor) ?? actor;
}

export function describeAudit(e: Pick<AuditEntry, 'actor' | 'action' | 'detail'>, names: AuditNames): string {
  const d = e.detail as D;
  const who = auditActor(e.actor, names);
  const doc = (id: unknown, fallback?: unknown) => {
    const s = str(id);
    const name = (s && names.evidence(s)) ?? str(fallback);
    return name ? q(name) : s ? `document ${s}` : 'a document';
  };
  const person = (id: unknown) => (str(id) && names.member(str(id)!)) ?? str(id) ?? 'someone';
  const model = () => {
    const m = str(d.servedModel) ?? str(d.requestedModel) ?? str(d.model);
    const p = str(d.profile);
    return `${m ?? 'a model'}${p ? ` (${p})` : ''}`;
  };
  const where = () => {
    const access = str(d.access);
    return `${str(d.endpoint) ?? 'its endpoint'}${access ? `, a ${access} endpoint` : ''}`;
  };
  const computer = () => (str(d.clientHost) ? ` from ${str(d.clientHost)}` : '');
  const helper = () => (str(d.delegatedRun) ? ` (as a helper on a delegated task, ${str(d.delegatedRun)})` : '');

  switch (e.action) {
    case 'app.start':
      return `The app started${str(d.version) ? ` (version ${d.version})` : ''}.`;
    case 'app.sign_in':
      return `${who} connected to the workspace server ${str(d.server) ?? ''}.`.replace(' .', '.');
    case 'app.sign_out':
      return `${who} disconnected from the workspace server ${str(d.server) ?? ''}.`.replace(' .', '.');
    case 'app.sync_rejected':
      return `The server refused ${plural(num(d.entries) ?? 0, 'log entry', 'log entries')}${str(d.reason) ? `: ${short(str(d.reason)!)}` : ''}.`;
    case 'workspace.switch_profile':
      return `${who} switched to acting as ${person(d.to)}.`;
    case 'settings.update':
      return `${who} changed settings${list(d.sections).length ? `: ${series(list(d.sections).map(String))}` : ''}.`;
    case 'member.add':
      return `${who} added ${str(d.name) ?? 'a person'} as ${str(d.role) ?? 'a member'}.`;
    case 'member.update':
      return d.self
        ? `${who} changed their own name or email.`
        : `${who} set ${person(d.memberId)}'s role to ${str(d.role) ?? 'unknown'}.`;
    case 'member.remove':
      return `${who} removed ${person(d.memberId)}.`;
    case 'model_profile.save':
      return `${who} saved the AI model ${str(d.name) ?? ''} (${str(d.model) ?? 'unknown model'} at ${str(d.endpoint) ?? 'its default endpoint'})${d.keyChanged ? ', with a new API key' : ''}.`.replace(
        '  ',
        ' ',
      );
    case 'model_profile.test':
      return `${who} tested ${str(d.model) ?? 'a model'} at ${str(d.endpoint) ?? 'its endpoint'}: ${d.ok ? 'it answered' : 'it failed'}${num(d.ms) !== undefined ? ` in ${d.ms} ms` : ''}.`;
    case 'model_profile.remove':
      return `${who} removed an AI model.`;
    case 'connection.add':
      return `${who} connected ${str(d.provider) ?? 'a storage provider'}${str(d.account) ? ` as ${str(d.account)}` : ''}.`;
    case 'connection.remove':
      return `${who} removed a storage connection.`;
    case 'project.create':
      return `${who} created the project ${q(str(d.name) ?? 'untitled')}.`;
    case 'project.update':
      return `${who} changed the project's ${series(Object.keys(d)) || 'details'}.`;
    case 'document.export':
      return `${who} exported the comments on ${doc(d.evidenceId, d.name)} as ${d.format === 'docx' ? 'a Word document' : 'a PDF'}: ${num(d.highlights) ?? 0} highlight${num(d.highlights) === 1 ? '' : 's'} and ${num(d.findings) ?? 0} finding${num(d.findings) === 1 ? '' : 's'} (${bytes(num(d.bytes))}, SHA-256 ${hash(d.sha256)}).${d.searchable ? ` Its pages went as a searchable PDF, laid over with the text read by ${str((d.searchable as { engine?: unknown }).engine) ?? 'OCR'}.` : ''}`;
    case 'evidence.save_derived':
      return `${who} saved ${doc(d.evidenceId, d.name)} as a new file in the ${str(d.folder) ?? '_CiteSeal'} folder${d.provider === 'local' ? ' on this computer' : ''} (SHA-256 ${hash(d.sha256)}).`;
    case 'evidence.positions':
      return `${who} kept where the words sit on the scanned pages of ${doc(d.evidenceId, d.name)} with it, as a file of its own (${bytes(num(d.size))}, SHA-256 ${hash(d.sha256)}).`;
    case 'evidence.save_copy': {
      const layer = d.searchable as { engine?: unknown; originalSha256?: unknown } | undefined;
      if (layer)
        return `${who} saved ${doc(d.evidenceId, d.name)} to a file as a searchable PDF, its pages laid over with the text read by ${str(layer.engine) ?? 'OCR'} (${bytes(num(d.bytes))}, SHA-256 ${hash(d.sha256)}; the original's is ${hash(layer.originalSha256)}).`;
      return `${who} saved a copy of ${doc(d.evidenceId, d.name)} to a file (${bytes(num(d.bytes))}, SHA-256 ${hash(d.sha256)}).`;
    }
    case 'chat.export':
      return `${who} exported the session ${q(str(d.title) ?? 'untitled')} as ${d.format === 'docx' ? 'a Word document' : 'a PDF'}: ${num(d.turns) ?? 0} message${num(d.turns) === 1 ? '' : 's'} and ${num(d.steps) ?? 0} step${num(d.steps) === 1 ? '' : 's'} (${bytes(num(d.bytes))}, SHA-256 ${hash(d.sha256)}).`;
    case 'finding.second_check':
      return `${who} had ${str(d.model) ?? str(d.profile) ?? 'a model'} check whether the quotations behind the finding ${q(str(d.title) ?? 'untitled')} support it: ${({ supports: 'it said they do', partly: 'it said they do in part', 'does-not-support': 'it said they do not', contradicts: 'it said they contradict it' } as Record<string, string>)[String(d.verdict)] ?? 'it answered'}. The model's reading, not a verification.`;
    case 'draft.cite_check':
      return `${who} cite-checked ${doc(d.evidenceId, d.name)} (SHA-256 ${hash(d.sha256)}) against ${plural(num(d.documentsSearched) ?? 0, 'document')}: of ${plural(num(d.quotations) ?? 0, 'quotation')}, ${num(d.verified) ?? 0} verified, ${num(d.wrongPage) ?? 0} on another page, ${num(d.otherDocument) ?? 0} in another document, ${num(d.differs) ?? 0} not word for word and ${num(d.notFound) ?? 0} not found.`;
    case 'draft.cite_check_export':
      return `${who} saved the cite-check of ${doc(d.evidenceId, d.name)} as a PDF (${bytes(num(d.bytes))}, SHA-256 ${hash(d.sha256)}).`;
    case 'project.export':
      if (d.format === 'xlsx')
        return `${who} exported the project's findings as an Excel workbook: ${plural(num(d.findings) ?? 0, 'finding')} and ${plural(num(d.quotations) ?? 0, 'quotation')} (${bytes(num(d.bytes))}, SHA-256 ${hash(d.sha256)}).`;
      if (d.format === 'docx')
        return `${who} exported the project's review report as a Word document (${bytes(num(d.bytes))}, SHA-256 ${hash(d.sha256)}).`;
      return `${who} exported the project as ${String(d.format ?? '').toUpperCase() || 'a file'} (${bytes(num(d.bytes))}, SHA-256 ${hash(d.sha256)}).`;
    case 'project.search': {
      const sent = list(d.sentTo)
        .map((s) => str((s as D).provider))
        .filter(Boolean) as string[];
      return (
        `${who} searched the project for ${q(String(d.query ?? ''))}: ${plural(num(d.documentsMatching) ?? 0, 'document')} matched.` +
        (sent.length ? ` The search words were sent to ${series(sent)}.` : '')
      );
    }
    case 'project.index_delete':
      return `${who} deleted the project's search index.`;
    case 'policy.snapshot':
      return `${who} ${d.ok ? 'saved a copy of' : 'could not save'} the provider's policy page ${str(d.url) ?? ''}.`.replace(
        ' .',
        '.',
      );
    case 'source.add':
      return `${who} added ${d.uploads ? 'the uploaded-files folder' : str(d.folder) ? `the folder ${str(d.folder)}` : `a ${str(d.provider) ?? ''} folder${str(d.root) ? ` (${str(d.root)})` : ''}`} as a source.`;
    case 'source.remove':
      return `${who} removed a source.`;
    case 'source.anchor':
      return `${who}'s app noted which ${str(d.provider) === 'dropbox' ? 'Dropbox ' : ''}shared folder a source is in, so each member's app finds it in their own account.`;
    case 'source.relocate': {
      const from = (d.from ?? {}) as D;
      const to = (d.to ?? {}) as D;
      const acct = (x: D) => (str(x.account) ? ` (${str(x.account)})` : '');
      return `${who} pointed a ${str(d.provider) ?? 'cloud'} folder at its new place: from ${str(from.folder) ?? '/'}${acct(from)} to ${str(to.folder) ?? '/'}${acct(to)}. ${plural(num(d.relocated) ?? 0, 'document')} found there by fingerprint ${num(d.relocated) === 1 ? 'was' : 'were'} re-pointed${num(d.notFound) ? `; ${plural(num(d.notFound)!, 'document')} ${num(d.notFound) === 1 ? 'was' : 'were'} not found` : ''}.`;
    }
    case 'upload.add':
      return `${who} uploaded ${q(str(d.name) ?? 'a file')} (${bytes(num(d.size))}, SHA-256 ${hash(d.sha256)}).`;
    case 'chat.create':
      return `${who} started a session with ${model()}.`;
    case 'chat.rename':
      return `${who} renamed the session ${q(str(d.from) ?? '')} to ${q(str(d.to) ?? '')}.`;
    case 'chat.archive':
      return `${who} archived the session ${q(str(d.title) ?? '')}.`;
    case 'chat.unarchive':
      return `${who} brought back the archived session ${q(str(d.title) ?? '')}.`;
    case 'chat.model':
      return `${who} switched the session to ${model()} at ${where()}.`;
    case 'chat.user_message':
      return `${who} sent a message of ${plural(num(d.chars) ?? 0, 'character')}.`;
    case 'chat.cancel':
      return `${who} stopped the assistant.`;
    case 'model.request': {
      const docs = list(d.evidenceSent).length;
      const pics = num(d.pictureCount) ?? list(d.picturesSent).length;
      const small = num(d.smallPictureCount) ?? 0;
      const what =
        d.purpose === 'transcribe'
          ? `page ${num(d.page) ?? '?'} of ${doc(list(d.picturesSent)[0])} as a picture, to transcribe it`
          : d.purpose === 'look'
            ? `${num(d.page) ? `page ${num(d.page)} of ` : ''}${doc(list(d.picturesSent)[0])} as a picture, to look at it for a session whose model does not read pictures`
            : d.purpose === 'read-label'
              ? `page ${num(d.page) ?? '?'} of ${doc(list(d.picturesSent)[0])} as a picture, to read its exhibit label`
              : `${plural(num(d.charsSent) ?? 0, 'character')} of conversation${docs ? `, including text from ${plural(docs, 'document')}` : ''}${pics ? ` and ${plural(pics, 'picture')}${small ? ` (${small} small)` : ''}` : ''}${d.purpose === 'compact' ? ', to have it summarized' : ''}`;
      return `${who} sent ${what} to ${model()} at ${where()}${computer()}${helper()}.`;
    }
    case 'model.response': {
      const tools = list(d.toolCalls).map(String);
      const u = d.usage as D | undefined;
      const tokens =
        u && num(u.inputTokens) !== undefined
          ? ` (${num(u.inputTokens)} tokens in, ${num(u.outputTokens) ?? 0} out)`
          : '';
      const stop =
        d.stop === 'max_tokens'
          ? ' It was cut off at the output limit.'
          : d.stop === 'refusal'
            ? ' It declined to answer.'
            : '';
      // Thinking returned encrypted, and left unread as the model's settings ask, is accounted for by size and hash.
      const unread =
        d.reasoningSkipped === true
          ? ` Its thinking (${plural(num(d.reasoningChars) ?? 0, 'character')}, SHA-256 ${hash(d.reasoningSha256)}) was not read, as the model's settings ask.`
          : '';
      if (d.purpose === 'compact')
        return `${model()} returned its summary of the conversation so far${tokens}.${stop}${unread}`;
      if (d.purpose === 'transcribe')
        return `${model()} returned its transcript of page ${num(d.page) ?? '?'}${tokens}.${stop}`;
      if (d.purpose === 'read-label')
        return `${model()} returned what it reads as the exhibit label on page ${num(d.page) ?? '?'}${tokens}. It is a suggestion; a person decides whether to use it.${stop}`;
      return `${model()} answered${tools.length ? ` and asked to use ${series(tools)}` : ' with text only'}${tokens}.${stop}${unread}`;
    }
    case 'chat.compact': {
      const docs = list(d.evidenceSent).length;
      const why =
        d.reason === 'overflow'
          ? 'the model refused it as too long'
          : d.reason === 'manual'
            ? 'the reviewer asked for it'
            : 'it had grown too long to keep sending';
      return `The conversation so far (${plural(num(d.charsSent) ?? 0, 'character')}${docs ? `, with text from ${plural(docs, 'document')}` : ''}) was replaced, for the model only, by a summary of ${plural(num(d.summaryChars) ?? 0, 'character')} (SHA-256 ${hash(d.summarySha256)}), because ${why}. The session itself keeps every message.`;
    }
    case 'model.retry':
      return `The connection to ${model()} dropped (${short(str(d.message) ?? 'unknown error', 80)}${str(d.cause) ? `: ${short(str(d.cause)!, 80)}` : ''}); the call is sent again after ${plural(Math.round((num(d.waitMs) ?? 0) / 1000), 'second')}${helper()}.`;
    case 'model.error':
      return `The model call failed: ${short(str(d.message) ?? 'unknown error', 160)}`;
    case 'project.backup_reader':
      return str(d.profile)
        ? `${who} chose ${str(d.profile)} (${str(d.model) ?? 'its model'} at ${str(d.endpoint) ?? 'its endpoint'}) to read, in this project, what a session's model's provider refuses for its content; those pages are sent there.`
        : `${who} stopped having another model read what a session's model's provider refuses in this project.`;
    case 'project.models': {
      const said: string[] = [];
      const which = (v: unknown) =>
        str((v as D | null)?.profile) ? `${str((v as D).profile)} (${str((v as D).model) ?? 'its model'})` : null;
      if ('model' in d)
        said.push(
          which(d.model) ? `new sessions start on ${which(d.model)}` : 'new sessions start on the default model',
        );
      if ('vision' in d)
        said.push(
          which(d.vision)
            ? `${which(d.vision)} looks at pictures for a session whose model cannot, and the pictures are sent there`
            : 'no other model looks at pictures for a session whose model cannot',
        );
      if ('backup' in d)
        said.push(
          which(d.backup)
            ? `${which(d.backup)} reads what a session's model's provider refuses, and those pages are sent there`
            : "no other model reads what a session's model's provider refuses",
        );
      if ('transcribeFrom' in d)
        said.push(
          `transcripts are made from ${d.transcribeFrom === 'pictures' ? 'page pictures' : 'the text read by OCR'} unless chosen otherwise`,
        );
      return `${who} changed this project's models on this computer: ${said.join('; ') || 'nothing'}.`;
    }
    case 'model.refused':
      return `${model()}'s content filter refused what it was sent (${str(d.code) ?? 'no code'}${str(d.message) ? `: ${q(short(str(d.message)!, 120))}` : ''}); the latest text it was given is taken out and the call sent again without it${helper()}.`;
    case 'agent.tool_call':
      return describeTool(str(d.delegatedRun) ? `${who}, as a helper on a delegated task,` : who, d, doc);
    case 'agent.delegate':
      if (d.stage === 'go_on_asked')
        return `The helper on ${q(str(d.title) ?? 'untitled')} reached its step limit after ${plural(num(d.steps) ?? 0, 'step')} and asked the reviewer whether it may go on.`;
      if (d.stage === 'go_on_answered')
        return `${who} ${d.goOn ? 'let the helper' : 'had the helper'} on ${q(str(d.title) ?? 'untitled')} ${d.goOn ? 'go on past its step limit' : 'stop at its step limit and report'}, after ${plural(num(d.steps) ?? 0, 'step')}.`;
      if (d.stage === 'question')
        return `A helper asked a question (${plural(num(d.questionChars) ?? 0, 'character')}, SHA-256 ${hash(d.questionSha256)}).`;
      if (d.stage === 'answer')
        return `${d.by === 'reviewer' ? 'The reviewer' : 'The assistant'} answered a helper's question (${plural(num(d.answerChars) ?? 0, 'character')}, SHA-256 ${hash(d.answerSha256)}).`;
      return d.stage === 'start'
        ? `${who} handed the task ${q(str(d.title) ?? 'untitled')} to a helper (${plural(num(d.taskChars) ?? 0, 'character')} of brief, SHA-256 ${hash(d.taskSha256)}).`
        : `The helper on ${q(str(d.title) ?? 'untitled')} ${d.outcome === 'done' ? 'finished' : d.outcome === 'limit' ? 'reached its step limit' : d.outcome === 'stopped' ? 'was stopped' : d.outcome === 'refused' ? "could not go on, as the model's provider refused its text" : 'failed'} after ${plural(num(d.steps) ?? 0, 'step')} and reported back ${plural(num(d.reportChars) ?? 0, 'character')} (SHA-256 ${hash(d.reportSha256)}); its full history is kept with the session (SHA-256 ${hash(d.historySha256)}).`;
    case 'evidence.acquire': {
      // The app reading a folder in the background names the person it did it for.
      const forWhom = str(d.userName) && who !== str(d.userName) ? ` for ${str(d.userName)}` : '';
      const what = `${bytes(num(d.size))}, SHA-256 ${hash(d.sha256)}`;
      // A folder on this computer has no provider's hash: the app hashes the file when it lists the folder and again
      // when it reads it, so what was compared is two readings of the file.
      if (d.provider === 'local')
        return `${who} read ${q(str(d.path) ?? 'a file')} from a folder on this computer${forWhom} and recorded it (${what})${d.providerHashVerified === true ? '; it read the same both times it was read' : d.providerHashVerified === false ? '; it did NOT read the same both times it was read' : ''}.`;
      return `${who} acquired ${q(str(d.path) ?? 'a file')} from ${PROVIDER[str(d.provider) ?? ''] ?? str(d.provider) ?? 'a source'}${forWhom} (${what})${d.providerHashVerified === true ? "; it matched the provider's own hash" : d.providerHashVerified === false ? "; it did NOT match the provider's own hash" : ''}.`;
    }
    case 'evidence.relocate': {
      const from = (d.from ?? {}) as D;
      const to = (d.to ?? {}) as D;
      return `${who} found ${doc(d.evidenceId, d.name)} at ${q(str(to.path) ?? '')}, by ${d.matchedBy === 'provider-hash' ? "the provider's own hash" : 'its SHA-256'} (${hash(d.sha256)}); it was on record at ${q(str(from.path) ?? '')}.`;
    }
    case 'evidence.not_found':
      return `${who} did not find ${doc(d.evidenceId, d.name)} (SHA-256 ${hash(d.sha256)}) in the folder chosen for it${str(d.changedFile) ? `; a file of the same name, ${q(str(d.changedFile)!)}, has different content` : ''}. Its record still names ${q(str(d.path) ?? '')}.`;
    case 'evidence.access': {
      // Opened on the person's own phone or tablet: "Rey Rodrigues opened “Ledger.pdf” on an iPhone 16 Pro (to check a finding)."
      if (d.via === 'device' && d.device && typeof d.device === 'object') {
        const device = d.device as Record<string, unknown>;
        const what = str(device.model) ?? (device.kind === 'tablet' ? 'tablet' : 'phone');
        const reason = str(d.reason) ? ` (${str(d.reason)})` : '';
        return `${who} opened ${doc(d.evidenceId, d.name)} on ${/^[aeiou]/i.test(what) ? 'an' : 'a'} ${what}${reason}.`;
      }
      const how = str(d.via) ? ` (${VIA[str(d.via)!] ?? str(d.via)})` : '';
      const through = str(d.derivativeName) ? ` through its copy ${q(str(d.derivativeName)!)}` : '';
      const forWhom =
        str(d.userName) && e.actor.startsWith('agent:')
          ? ''
          : str(d.userName) && who !== str(d.userName)
            ? ` for ${str(d.userName)}`
            : '';
      // The app reading in the background for someone reads "The app opened … for Rey Rodrigues (to …) on <computer>".
      const byApp = e.actor === 'system';
      const on = byApp && str(d.clientHost) ? ` on ${str(d.clientHost)}` : computer();
      return `${who} opened ${doc(d.evidenceId, d.name)}${through}${byApp ? `${forWhom}${how}` : `${how}${forWhom}`}${str(d.model) ? `, for ${str(d.model)} at ${str(d.endpoint) ?? 'its endpoint'}` : ''}${on}.`;
    }
    // The password itself is never written to the log.
    case 'evidence.unlock':
      return `${who} opened ${doc(d.evidenceId, d.name)} (SHA-256 ${hash(d.sha256)}) with its password, which is kept for the project on this computer.`;
    case 'evidence.derive': {
      if (d.method === 'email-attachment')
        return `${who} unpacked the attachment ${q(str(d.attachment) ?? str(d.name) ?? 'a file')} from ${doc(d.parentEvidenceId)}, recorded as ${q(str(d.name) ?? 'a new file')} (SHA-256 ${hash(d.sha256)}).`;
      if (d.method === 'archive-entry')
        return `${who} unpacked ${q(str(d.entry) ?? str(d.name) ?? 'a file')} from the archive ${doc(d.parentEvidenceId)}, recorded as ${q(str(d.name) ?? 'a new file')} (SHA-256 ${hash(d.sha256)}).`;
      if (d.method === 'split-pdf') {
        const [from, to] = list(d.pages).map(Number);
        const by =
          d.proposedBy === 'detector'
            ? "the app's detector proposed the boundaries"
            : d.proposedBy === 'assistant'
              ? 'the assistant proposed the boundaries'
              : 'the boundaries were drawn by a person';
        const read = str(d.titleReadBy)
          ? `; the title was read from the first page by ${str(d.titleReadBy)} and accepted by a person`
          : '';
        return `${who} made ${pagesInWords(from, to)} of ${doc(d.parentEvidenceId)} a document of its own${str(d.title) ? `, titled ${q(str(d.title)!)}` : ''}, recorded as ${q(str(d.name) ?? 'a new file')} (SHA-256 ${hash(d.sha256)}); ${by}${read}.`;
      }
      if (d.method === 'assistant-document')
        return `${who} saved a document it wrote, ${q(str(d.name) ?? 'a new file')}, based on ${series(list(d.basedOn).map((id) => doc(id)))}${num(d.quotationsChecked) !== undefined ? `, with ${plural(num(d.quotationsChecked)!, 'quotation')} checked word for word` : ''} (SHA-256 ${hash(d.sha256)}).`;
      const kind =
        d.method === 'frozen-pdf'
          ? 'a frozen PDF copy'
          : d.method === 'ocr-pdf'
            ? `a searchable PDF copy, its pages laid over with the text read by ${str(d.engine) ?? 'OCR'}`
            : d.method === 'picture-copy'
              ? `a PNG copy, decoded by ${str(d.engine) ?? 'a HEIC decoder'}`
              : d.method === 'video-frame'
                ? `a still frame at ${num(d.atSeconds) ?? 0} seconds`
                : d.method === 'model-transcript'
                  ? `a formatted transcript written by ${str(d.engine) ?? 'a model'}`
                  : d.method === 'speech-transcript'
                    ? `a transcript of the speech, written by ${str(d.engine) ?? 'a speech recognizer'}`
                    : `a plain-text version read by ${str(d.engine) ?? 'OCR'}`;
      return `${who} made ${kind} of ${doc(d.parentEvidenceId)}, saved as ${q(str(d.name) ?? 'a new file')} (SHA-256 ${hash(d.sha256)}).`;
    }
    case 'evidence.delete': {
      const kind =
        d.method === 'speech-transcript'
          ? `transcript of the speech, written by ${str(d.engine) ?? 'a speech recognizer'}`
          : d.method === 'ocr-text'
            ? `plain-text version read by ${str(d.engine) ?? 'OCR'}`
            : `formatted transcript written by ${str(d.engine) ?? 'a model'}`;
      return `${who} deleted the ${kind}, ${q(str(d.name) ?? 'a transcript')} (SHA-256 ${hash(d.sha256)}), of ${doc(d.parentEvidenceId)}. The original is unchanged.`;
    }
    case 'finding.delete': {
      const f = (d.finding ?? {}) as { title?: unknown; status?: unknown };
      const why = str(d.transcriptName)
        ? `, which cited the transcript ${q(str(d.transcriptName)!)}, deleted with it`
        : '';
      return `${who} deleted the finding ${q(str(f.title) ?? 'untitled')}${str(f.status) ? ` (${str(f.status)})` : ''}${why}. The finding as it stood is kept in this entry.`;
    }
    case 'finding.edit': {
      const changed = Object.keys((d.changed ?? {}) as D);
      return `${who} changed the ${series(changed) || 'wording'} of a finding${d.status === 'proposed' ? '; it goes back to proposed, to be confirmed as it now reads' : ''}.`;
    }
    case 'search.model_download':
      return `${who} downloaded the search model ${str(d.model) ?? ''} (${bytes(num(d.bytes))}) from ${str(d.source) ?? 'its publisher'}, for search by meaning on this computer; every file matched its expected SHA-256.`;
    case 'search.meaning_on':
      return `${who} turned on search by meaning on this computer: the text of readable documents is turned into vectors here, and searches find pages near in meaning too. Nothing leaves the computer.`;
    case 'search.meaning_off':
      return `${who} turned off search by meaning on this computer; its vectors were deleted.`;
    case 'speech.model_download':
      return `${who} downloaded the speech model ${str(d.model) ?? ''} (${bytes(num(d.bytes))}) from ${str(d.source) ?? 'its publisher'}; every file matched its expected SHA-256.`;
    case 'evidence.verify': {
      const failed = list(d.failed).length;
      return `${who} checked ${plural(num(d.checked) ?? 0, 'document')} against their fingerprints: ${failed ? `${failed} did NOT match` : 'all matched'}${num(d.unreachable) ? `, ${d.unreachable} could not be reached` : ''}.`;
    }
    case 'evidence.integrity_failure':
      if (d.provider === 'local')
        return `A file in a folder on this computer changed while it was being read, so it did not read the same twice, and was not accepted: ${q(str(d.path) ?? 'unknown')}.`;
      return `A file from ${str(d.provider) ?? 'a source'} did not match the provider's own hash and was not accepted: ${q(str(d.path) ?? 'unknown')}.`;
    case 'evidence.changed_at_source':
      return `${q(str(d.path) ?? 'A document')} has changed at its source since it was acquired: its SHA-256 is now ${hash(d.nowSha256)}, not ${hash(d.recordedSha256)}.`;
    case 'finding.record': {
      const cites = list(d.citations).map((c) => `${doc((c as D).evidenceId)} p. ${(c as D).page}`);
      return `${who} recorded the finding ${q(str(d.title) ?? 'untitled')}${str(d.severity) ? ` (${str(d.severity)})` : ''}${cites.length ? `, citing ${series(cites)}` : ''}.`;
    }
    case 'finding.rejected_unverified':
      return `The app refused the assistant's finding ${q(str(d.title) ?? 'untitled')} because its quotes could not be found in the documents.`;
    case 'document.rejected_unverified':
      return `The app refused to save the assistant's document ${q(str(d.title) ?? 'untitled')} because ${plural(list(d.problems).length, 'citation')} in it could not be found in the documents.`;
    case 'crosscheck.run':
      return `${who} checked ${str(d.documents) ?? 'the'} documents against each other and shared the results with the project.`;
    case 'finding.review':
      return `${who} marked a finding as ${str(d.status) ?? 'reviewed'}.`;
    case 'fact.record': {
      const cites = list(d.citations).map((c) => `${doc((c as D).evidenceId)} p. ${(c as D).page}`);
      const date = str(d.date);
      const when = date
        ? factWhen({ date, until: str(d.until), approximate: d.approximate === true }).replace(/^About/, 'about')
        : 'no date';
      return `${who} added to the chronology, under ${when}: ${q(short(str(d.statement) ?? ''))}${cites.length ? `, citing ${series(cites)}` : ', with no quotation'}.`;
    }
    case 'fact.rejected_unverified':
      return `The app refused the assistant's entry in the chronology ${q(short(str(d.statement) ?? ''))} because its quotes could not be found in the documents.`;
    case 'fact.review': {
      const together = num(d.together) ?? 1;
      return `${who} marked a fact in the chronology as ${str(d.status) ?? 'reviewed'}${together > 1 ? `, one of ${together} marked together` : ''}.`;
    }
    case 'fact.edit': {
      const fields = Object.keys((d.changed as D | undefined) ?? {}).map((k) => FACT_FIELD[k] ?? k);
      return `${who} changed a fact in the chronology: its ${series(fields.length ? fields : ['wording'])}${d.status === 'proposed' ? '. It is proposed again, for someone to confirm' : ''}.`;
    }
    case 'fact.amend': {
      const changed = (d.changed as D | undefined) ?? {};
      const fields = Object.keys(changed).map((k) => (k === 'citations' ? 'quotations' : (FACT_FIELD[k] ?? k)));
      const before = (changed.statement as D | undefined)?.from;
      return `${who} amended an entry it had proposed in the chronology: its ${series(fields.length ? fields : ['wording'])}${typeof before === 'string' ? `; it said ${q(short(before))}` : ''}. Its reason: ${q(short(str(d.reason) ?? '', 200))}.`;
    }
    case 'fact.withdraw':
      return `${who} withdrew an entry it had proposed in the chronology, ${q(short(str(d.statement) ?? ''))}. Its reason: ${q(short(str(d.reason) ?? '', 200))}.`;
    case 'person.amend': {
      const changed = (d.changed as D | undefined) ?? {};
      const fields = Object.keys(changed).map((k) => (k === 'citations' ? 'quotations' : (PERSON_FIELD[k] ?? k)));
      return `${who} amended the entry it had proposed for ${q(str(d.name) ?? 'someone')} in who's who: its ${series(fields.length ? fields : ['details'])}. Its reason: ${q(short(str(d.reason) ?? '', 200))}.`;
    }
    case 'person.withdraw':
      return `${who} withdrew the entry it had proposed for ${q(str(d.name) ?? 'someone')} in who's who. Its reason: ${q(short(str(d.reason) ?? '', 200))}.`;
    case 'person.record': {
      const cites = list(d.citations).map((c) => `${doc((c as D).evidenceId)} p. ${(c as D).page}`);
      const also = list(d.aliases).length ? `, also named ${series(list(d.aliases).map((a) => q(String(a))))}` : '';
      return `${who} added ${q(str(d.name) ?? 'someone')} to who's who${str(d.role) ? ` as ${q(short(str(d.role)!))}` : ''}${also}${cites.length ? `, citing ${series(cites)}` : ''}.`;
    }
    case 'person.names': {
      const cites = list(d.citations).map((c) => `${doc((c as D).evidenceId)} p. ${(c as D).page}`);
      return `${who} added ${series(list(d.added).map((a) => q(String(a))))} as other names of ${q(str(d.name) ?? 'someone')} in who's who${cites.length ? `, citing ${series(cites)}` : ''}.`;
    }
    case 'person.rejected_unverified':
      return `The app refused the assistant's entry in who's who for ${q(str(d.name) ?? 'someone')} because its quotes could not be found in the documents, or did not contain the names given.`;
    case 'person.review':
      return `${who} marked an entry in who's who as ${str(d.status) ?? 'reviewed'}.`;
    case 'person.edit': {
      const fields = Object.keys((d.changed as D | undefined) ?? {}).map((k) => PERSON_FIELD[k] ?? k);
      return `${who} changed an entry in who's who: its ${series(fields.length ? fields : ['details'])}${d.status === 'proposed' ? '. It is proposed again, for someone to confirm' : ''}.`;
    }
    case 'table.create':
      return `${who} set up the review table ${q(str(d.name) ?? 'untitled')}, asking ${plural(list(d.columns).length, 'question')} of ${plural(num(d.rows) ?? 0, 'document')}.`;
    case 'table.edit': {
      const c = (d.changes ?? {}) as D;
      const parts = [
        (c.renamed as D | undefined) ? `renamed it ${q(str((c.renamed as D).to) ?? '')}` : '',
        list(c.added).length ? `added ${series(list(c.added).map((x) => q(String(x))))}` : '',
        list(c.removed).length ? `took out ${series(list(c.removed).map((x) => q(String(x))))}` : '',
        list(c.reworded).length ? `asked ${series(list(c.reworded).map((x) => q(String(x))))} differently` : '',
        num(c.rowsAdded) ? `added ${plural(num(c.rowsAdded)!, 'document')}` : '',
        num(c.rowsRemoved) ? `took out ${plural(num(c.rowsRemoved)!, 'document')}` : '',
      ].filter(Boolean);
      const gone = num(c.cellsRemoved) ? `; ${plural(num(c.cellsRemoved)!, 'answer')} went with them` : '';
      return `${who} changed the review table ${q(str(d.name) ?? 'untitled')}${parts.length ? `: ${series(parts)}` : ''}${gone}.`;
    }
    case 'table.assign': {
      const docs = list(d.documents).map((x) => q(String(x)));
      const which = num(d.rows) === 1 && docs.length ? docs[0] : plural(num(d.rows) ?? 0, 'document');
      return str(d.to)
        ? `${who} gave ${which} of the review table ${q(str(d.name) ?? 'untitled')} to ${names.member(str(d.to)!) ?? 'a teammate'} to answer and check.`
        : `${who} took ${which} of the review table ${q(str(d.name) ?? 'untitled')} back from whoever had them.`;
    }
    case 'table.delete':
      return `${who} deleted the review table ${q(str(d.name) ?? 'untitled')}, with its ${plural(num(d.cells) ?? 0, 'answer')}.`;
    case 'document.table_export':
      return `${who} saved a table from page ${num(d.page) ?? '?'} of ${doc(d.evidenceId, d.name)} as an Excel workbook (${bytes(num(d.bytes))}, SHA-256 ${hash(d.sha256)}). The grid was worked out from where the words sit on the page.`;
    case 'document.table_dismiss':
      return `${who} said the table found on page ${num(d.page) ?? '?'} of ${doc(d.evidenceId, d.name)} is not a table.`;
    case 'document.table_restore':
      return `${who} showed the table dismissed on page ${num(d.page) ?? '?'} of ${doc(d.evidenceId, d.name)} as a table again.`;
    case 'table.export':
      return `${who} exported the review table ${q(str(d.name) ?? 'untitled')} as ${str(d.format) === 'csv' ? 'a CSV file' : 'an Excel workbook'} (SHA-256 ${hash(d.sha256)}).`;
    case 'cell.record':
    case 'cell.edit': {
      const cites = list(d.citations).map((c) => `p. ${(c as D).page}`);
      const said = d.notStated ? 'that it does not say' : q(short(str(d.answer) ?? ''));
      return `${who} ${e.action === 'cell.edit' ? 'changed the answer of' : 'answered'} ${doc(d.evidenceId)} in a review table: ${said}${cites.length ? `, citing ${series(cites)}` : ''}.`;
    }
    case 'cell.rejected_unverified':
      return `The app refused the assistant's answer for ${doc(d.evidenceId)} in a review table because its quotes could not be found in that document.`;
    case 'cell.review': {
      const together = num(d.together) ?? 1;
      return `${who} marked the answer of ${doc(d.evidenceId)} in a review table as ${str(d.status) ?? 'reviewed'}${together > 1 ? `, one of ${together} marked together` : ''}.`;
    }
    case 'chronology.export':
      return `${who} exported the chronology as ${str(d.format) === 'csv' ? 'a CSV file' : str(d.format) === 'docx' ? 'a Word document' : 'a PDF'} (SHA-256 ${hash(d.sha256)}).`;
    case 'annotation.save':
      return `${who} ${d.edited ? 'changed' : 'added'} a ${str(d.color) ?? ''} highlight on page ${num(d.page) ?? '?'} of ${doc(d.evidenceId, d.name)}: ${d.point ? `point ${num((d.point as { n?: number }).n) ?? ''}`.trim() : d.region ? 'an area of the page' : q(short(str(d.quote) ?? ''))}${str(d.comment) ? `, with the comment ${q(short(str(d.comment)!))}` : ''}${list(d.tags).length ? `, tagged ${series(list(d.tags).map((t) => q(String(t))))}` : ''}.`.replace(
        'a  highlight',
        'a highlight',
      );
    case 'annotation.remove':
      return `${who} removed a highlight on page ${num(d.page) ?? '?'} of ${doc(d.evidenceId)}: ${d.point ? `point ${num((d.point as { n?: number }).n) ?? ''}`.trim() : d.region ? 'an area of the page' : q(short(str(d.quote) ?? ''))}.`;
    case 'thread.reply':
    case 'thread.resolve':
    case 'thread.reopen': {
      const secs = num(d.atSeconds);
      const where =
        (d.target as D | undefined)?.kind === 'frame'
          ? `a frame captured at ${secs === undefined ? '?' : `${Math.floor(secs / 60)}:${String(Math.floor(secs % 60)).padStart(2, '0')}`} in ${doc(d.evidenceId, d.name)}`
          : `a highlight on page ${num(d.page) ?? '?'} of ${doc(d.evidenceId, d.name)}`;
      if (e.action === 'thread.resolve') return `${who} resolved the thread on ${where}.`;
      if (e.action === 'thread.reopen') return `${who} reopened the thread on ${where}.`;
      return `${who} replied on ${where}: ${q(short(str(d.body) ?? ''))}.`;
    }
    case 'thread.edit':
      return `${who} changed a reply from ${q(short(str(d.before) ?? ''))} to ${q(short(str(d.body) ?? ''))}.`;
    case 'thread.delete':
      return `${who} deleted a reply that said ${q(short(str(d.body) ?? ''))}.`;
    case 'file.label': {
      const parts = [
        str(d.title) && `title ${q(str(d.title)!)}`,
        str(d.category) && `category ${q(str(d.category)!)}`,
        list(d.tags).length && `tags ${series(list(d.tags).map(String))}`,
        str(d.authoredAt) && `written ${str(d.authoredAt)}`,
      ].filter(Boolean) as string[];
      return `${who} labeled ${q(str(d.name) ?? 'a file')}${parts.length ? `: ${parts.join('; ')}` : ''}.`;
    }
    case 'file.link':
      return `${who} linked ${q(str(d.fromName) ?? 'a file')} to ${q(str(d.toName) ?? 'a file')} as ${q(str(d.relation) ?? 'related')}.`;
    case 'file.unlink':
      return `${who} removed a ${q(str(d.relation) ?? '')} link between two files.`;
    case 'passage.link':
    case 'passage.note':
    case 'passage.unlink': {
      const end = (x: unknown) => {
        const e2 = (x ?? {}) as D;
        const what = e2.point
          ? `point ${num(e2.point) ?? ''}`.trim()
          : e2.region
            ? 'an area'
            : str(e2.quote)
              ? q(short(str(e2.quote)!, 60))
              : 'a passage';
        return e2.evidenceId
          ? `${what} on page ${num(e2.page) ?? '?'} of ${doc(e2.evidenceId)}`
          : 'a highlight since removed';
      };
      const why = str(d.note) ? `, because ${q(short(str(d.note)!))}` : '';
      if (e.action === 'passage.note')
        return str(d.note)
          ? `${who} said ${end(d.from)} and ${end(d.to)} are linked because ${q(short(str(d.note)!))}${str(d.was) ? `, where it said ${q(short(str(d.was)!))}` : ''}.`
          : `${who} took away why ${end(d.from)} and ${end(d.to)} are linked${str(d.was) ? `, which said ${q(short(str(d.was)!))}` : ''}.`;
      return e.action === 'passage.link'
        ? `${who} linked ${end(d.from)} to ${end(d.to)}${why}.`
        : `${who} removed the link between ${end(d.from)} and ${end(d.to)}.`;
    }
    case 'board.create':
    case 'board.save':
    case 'board.delete': {
      const name = q(str(d.name) ?? 'a board');
      if (e.action === 'board.delete') return `${who} deleted the board ${name}.`;
      const n = (k: string) => num(d[k]) ?? 0;
      const parts = [
        str(d.renamedFrom) && `renamed it from ${q(str(d.renamedFrom)!)}`,
        list(d.highlightsAdded).length && `brought on ${plural(list(d.highlightsAdded).length, 'highlight')}`,
        list(d.highlightsRemoved).length && `took off ${plural(list(d.highlightsRemoved).length, 'highlight')}`,
        n('notesAdded') && `wrote ${plural(n('notesAdded'), 'note')}`,
        n('notesRemoved') && `removed ${plural(n('notesRemoved'), 'note')}`,
        n('groupsAdded') && `made ${plural(n('groupsAdded'), 'group')}`,
        n('groupsRemoved') && `removed ${plural(n('groupsRemoved'), 'group')}`,
        n('edited') && `changed ${plural(n('edited'), 'note or heading', 'notes or headings')}`,
        n('moved') && `moved ${plural(n('moved'), 'card')}`,
      ].filter(Boolean) as string[];
      if (e.action === 'board.create')
        return `${who} made the board ${name}${parts.length ? ` and ${series(parts)}` : ''}.`;
      return `${who} changed the board ${name}${parts.length ? `: ${series(parts)}` : ''}.`;
    }
    default:
      return `${who}: ${e.action}.`;
  }
}

/** A cloud storage provider's name, from the code an entry records. */
const PROVIDER: Record<string, string> = { dropbox: 'Dropbox', onedrive: 'OneDrive', box: 'Box' };

/** What each way of opening a document means. */
const VIA: Record<string, string> = {
  open_document: 'to read it',
  read_pages: 'to read more pages',
  open_archive_entry: 'to read a file from an archive',
  search_document: 'to search in it',
  view_image: 'to look at a picture',
  video_overview: 'to look at the video',
  extract_facts: 'to pull out dates and amounts',
  compare_documents: 'to compare it',
  inspect_metadata: 'to inspect its metadata',
  cross_check_files: 'to check it against the other files',
  cross_check: 'to check it against the other files',
  search: 'to read it into the search index',
  search_project: 'to read it into the search index',
  viewer: 'in the viewer',
  unlock: 'to give its password',
  freeze: 'to freeze it',
  read_again: 'to read it again with text recognition',
  find_parts: 'to look for the documents inside it',
  read_labels: 'to read exhibit labels from its page pictures',
  split: 'to split it into documents',
  searchable_pdf: 'to make a searchable copy of it',
  find_document_parts: 'to look for the documents inside it',
  split_document: 'to split it into documents',
  transcribe: 'to transcribe it',
  speech: 'to write out its speech',
  transcribe_speech: 'to write out its speech',
  transcribe_document: 'to transcribe it',
  highlight_passage: 'to highlight a passage',
  annotate: 'to highlight it',
  record_finding: 'to check a quote in a finding',
  add_to_chronology: 'to check a quote for the chronology',
  add_person: "to check a quote for who's who",
  add_person_names: "to check a quote for who's who",
  amend_chronology_event: 'to check a quote for the chronology',
  amend_person: "to check a quote for who's who",
  answer_review_cell: 'to check a quote for a review table',
};

function describeTool(who: string, d: D, doc: (id: unknown, fallback?: unknown) => string): string {
  const i = (d.input ?? {}) as D;
  const tool = str(d.tool) ?? 'a tool';
  const failed = d.isError ? ` It failed: ${short(str(d.error) ?? 'unknown error', 160)}` : '';
  const end = (s: string) => `${who} ${s}.${failed}`;
  switch (tool) {
    case 'list_sources':
      return end("listed the project's sources");
    case 'list_folder':
      return end(`listed the folder ${str(i.folder_id) ? q(str(i.folder_id)!) : 'at the top of the source'}`);
    case 'search_files':
      return end(`searched file names for ${q(String(i.query ?? ''))}`);
    case 'open_document':
      return end(`opened ${q(str(i.file_id) ?? 'a file')}`);
    case 'read_pages':
      return end(`read ${doc(i.evidence_id)} from page ${num(i.start_page) ?? 1}`);
    case 'open_archive_entry':
      return end(`opened ${q(str(i.entry) ?? 'a file')} from the archive ${doc(i.evidence_id)}`);
    case 'search_document':
      return end(`searched ${doc(i.evidence_id)} for ${q(String(i.query ?? ''))}`);
    case 'search_project':
      return end(`searched every document for ${q(String(i.query ?? ''))}`);
    case 'delegate_task':
      return end(`handed the task ${q(str(i.title) ?? 'untitled')} to a helper and received its report`);
    case 'search_conversation':
      return end(
        num(i.message) !== undefined
          ? `read message ${num(i.message)} of the session again, from before it was summarized`
          : str(i.query)
            ? `searched the session from before it was summarized for ${q(str(i.query)!)}`
            : 'listed messages of the session from before it was summarized',
      );
    case 'record_finding':
      return end(`proposed the finding ${q(str(i.title) ?? 'untitled')}`);
    case 'list_findings':
      return end('listed the findings');
    case 'add_to_chronology':
      return end(`added ${q(short(str(i.statement) ?? ''))} to the chronology`);
    case 'list_chronology':
      return end('read the chronology');
    case 'chronology_coverage':
      return end(
        i.evidence_id
          ? `checked what the chronology covers of ${doc(i.evidence_id)}`
          : 'checked which documents the chronology rests on',
      );
    case 'add_person':
      return end(`added ${q(str(i.name) ?? 'someone')} to who's who`);
    case 'add_person_names':
      return end(`added other names to an entry in who's who`);
    case 'list_people':
      return end("read who's who");
    case 'amend_chronology_event':
      return end('amended an entry it had proposed in the chronology');
    case 'amend_person':
      return end("amended an entry it had proposed in who's who");
    case 'withdraw_entry':
      return end("withdrew an entry it had proposed in the chronology or who's who");
    case 'read_review_table':
      return end(str(i.table_id) ? 'read a review table' : 'listed the review tables');
    case 'answer_review_cell':
      return end(`answered for ${doc(i.evidence_id)} in a review table`);
    case 'add_review_rows':
      return end(
        list(i.folders).length
          ? `added the files of ${plural(list(i.folders).length, 'folder')} to a review table`
          : `added ${plural(list(i.files).length, 'file')} to a review table`,
      );
    case 'create_review_table':
      return end(`set up the review table ${q(str(i.name) ?? 'untitled')}`);
    case 'read_finding':
      return end('read a finding in full');
    case 'list_highlights':
      return end(
        str(i.evidence_id)
          ? `read the highlights and comments on ${doc(i.evidence_id)}`
          : 'read the highlights and comments in the project',
      );
    case 'list_evidence':
      return end('listed the documents opened so far');
    case 'cross_check_files':
      return end('checked every acquired document against the others');
    case 'inspect_metadata':
      return end(`inspected the metadata of ${doc(i.evidence_id)}`);
    case 'compare_documents':
      return end(`compared ${doc(i.evidence_id_a)} with ${doc(i.evidence_id_b)}`);
    case 'extract_facts':
      return end(`pulled dates, amounts and contacts out of ${doc(i.evidence_id)}`);
    case 'view_image':
      return end(
        `looked at ${num(i.page) ? `page ${i.page} of ` : num(i.at_seconds) !== undefined ? `the moment at ${i.at_seconds} s of ` : ''}${doc(i.evidence_id)}`,
      );
    case 'video_overview':
      return end(`looked at an overview of the video ${doc(i.evidence_id)}`);
    case 'transcribe_document':
      return end(`had ${doc(i.evidence_id)} transcribed`);
    case 'transcribe_speech':
      return end(`had the speech in ${doc(i.evidence_id)} written out`);
    case 'label_files':
      return end(`labeled ${plural(list(i.files).length || 1, 'file')}`);
    case 'link_files':
      return end(
        `linked ${q(str((i.from as D | undefined)?.file_id) ?? 'a file')} to ${q(str((i.to as D | undefined)?.file_id) ?? 'a file')} as ${q(str(i.relation) ?? 'related')}`,
      );
    case 'list_file_labels':
      return end('listed the file labels');
    case 'highlight_passage':
      return end(`highlighted a passage on page ${num(i.page) ?? '?'} of ${doc(i.evidence_id)}`);
    case 'freeze_document':
      return end(`made a frozen copy of ${doc(i.evidence_id)}`);
    case 'find_document_parts':
      return end(`looked for the documents inside ${doc(i.evidence_id)}`);
    case 'split_document':
      return end(`split ${doc(i.evidence_id)} into ${plural(list(i.parts).length || 1, 'document')}`);
    case 'ask_reviewer':
      return end(`asked the reviewer ${plural(list(i.questions).length || 1, 'question')}`);
    default:
      return end(`used the tool ${tool}`);
  }
}

/**
 * How an entry turned out, read from the entry alone. Most entries record something that simply
 * happened; a few record a failure, a refusal or a mismatch (`problem`), or a step that was cut
 * short or had to be tried again (`warning`).
 */
export type AuditStatus = 'ok' | 'warning' | 'problem';

/** The fingerprint the first entry of a log links to: there is nothing before it. */
export const AUDIT_GENESIS = '0'.repeat(64);

export const AUDIT_STATUS_LABEL: Record<AuditStatus, string> = {
  ok: 'Completed',
  warning: 'Cut short or retried',
  problem: 'Failed or refused',
};

const PROBLEM_ACTIONS = new Set([
  'model.error',
  'app.sync_rejected',
  'evidence.integrity_failure',
  'evidence.changed_at_source',
  'finding.rejected_unverified',
  'document.rejected_unverified',
  'fact.rejected_unverified',
  'person.rejected_unverified',
  'cell.rejected_unverified',
]);
const WARNING_ACTIONS = new Set(['model.retry', 'chat.cancel', 'evidence.not_found']);

export function auditStatus(e: Pick<AuditEntry, 'action' | 'detail'>): AuditStatus {
  const d = e.detail as D;
  if (PROBLEM_ACTIONS.has(e.action)) return 'problem';
  if (d.isError === true) return 'problem';
  if ((e.action === 'model_profile.test' || e.action === 'policy.snapshot') && d.ok === false) return 'problem';
  if (e.action === 'evidence.acquire' && d.providerHashVerified === false) return 'problem';
  if (e.action === 'evidence.verify' && list(d.failed).length > 0) return 'problem';
  if (e.action === 'agent.delegate' && (d.outcome === 'failed' || d.outcome === 'refused')) return 'problem';
  if (e.action === 'model.refused') return 'problem';
  if (WARNING_ACTIONS.has(e.action)) return 'warning';
  if (e.action === 'model.response' && (d.stop === 'max_tokens' || d.stop === 'refusal')) return 'warning';
  if (e.action === 'agent.delegate' && (d.outcome === 'limit' || d.outcome === 'stopped')) return 'warning';
  if (e.action === 'evidence.verify' && (num(d.unreachable) ?? 0) > 0) return 'warning';
  return 'ok';
}

/**
 * The documents an entry names, by evidence id, each with the file name the entry itself recorded
 * when it has one. Used to filter the log by file and to list them in an entry's details.
 */
export function auditFiles(e: Pick<AuditEntry, 'detail'>): { id: string; name?: string }[] {
  const d = e.detail as D;
  const input = (d.input ?? {}) as D;
  const found = new Map<string, string | undefined>();
  const add = (id: unknown, name?: unknown) => {
    const s = str(id);
    if (s && (!found.has(s) || (!found.get(s) && str(name)))) found.set(s, str(name));
  };
  add(d.evidenceId, d.name);
  add(d.parentEvidenceId);
  add(d.throughDerivative, d.derivativeName);
  for (const v of [d.evidenceSent, d.picturesSent, d.basedOn, d.failed]) list(v).forEach((id) => add(id));
  for (const c of list(d.citations)) add((c as D).evidenceId);
  add(input.evidence_id);
  add(input.evidence_id_a);
  add(input.evidence_id_b);
  return [...found].map(([id, name]) => (name ? { id, name } : { id }));
}
