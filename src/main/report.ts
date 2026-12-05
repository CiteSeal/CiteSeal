import { escapeHtml } from './util';
import { rewriteCitations, savedCitations } from '../shared/citations';
import { clip, plural } from '../shared/text';
import { type AuditNames, describeAudit } from '../shared/auditText';
import { auditActionLabel } from '../shared/auditActions';
import { plainMentions } from '../shared/mentions';
import {
  ACCESS_LABEL,
  ACCESS_TEXT,
  POLICIES_REVIEWED,
  presetOf,
  REGION_LABEL,
  ZDR_TEXT,
  type Access,
  type ProviderPreset,
  type Region,
} from '../shared/providers';
import { plainTools, TOOL_LABEL } from '../shared/toolLabels';
import { Marked } from 'marked';
import type {
  AuditEntry,
  AuditVerification,
  Chat,
  ChatMeta,
  EvidenceRecord,
  Fact,
  Finding,
  Member,
  Person,
  ModelKind,
  Project,
  ToolCall,
  ToolResult,
} from '../shared/types';
import type { PageSnapshot } from './policyPages';
import { sha256Hex } from './util';
import { CHRONOLOGY_STYLE, chronologyTable, peopleTable, place, rejectedFacts, when } from './chronologyReport';

/**
 * The page the PDF report of a review is printed from: findings, the documents behind them, the
 * models that read them and what their providers say about data, every conversation, and the
 * project's audit trail. It is plain HTML with no scripts, printed by the app's own print engine.
 */

/** One model endpoint the project's log shows a call to. */
export interface ModelUse {
  profile: string;
  endpoint: string;
  access: Access;
  /** The provider the app recognizes behind the endpoint; "custom" when it is not one it knows. */
  preset: ProviderPreset;
  region?: Region;
  models: string[];
  calls: number;
  firstAt: string;
  lastAt: string;
  /** Each data-handling note the owner had recorded for this model, with when it was in force. */
  notes: { text: string; firstAt: string; lastAt: string }[];
  /** Some calls asked OpenRouter to route only to zero-retention hosts. */
  zdrOnlyRequested: boolean;
}

/** Reads the model calls out of a project's audit entries. The log is the record; settings may have changed since. */
export function modelsUsed(entries: AuditEntry[]): ModelUse[] {
  const kinds = new Map<string, ModelKind>();
  for (const e of entries) {
    if (e.action === 'model.response' && typeof e.detail.kind === 'string')
      kinds.set(`${String(e.detail.profile)}|${String(e.detail.endpoint)}`, e.detail.kind as ModelKind);
  }
  const uses = new Map<string, ModelUse>();
  for (const e of entries) {
    if (e.action !== 'model.request' && e.action !== 'model.response') continue;
    const d = e.detail;
    const endpoint = String(d.endpoint ?? '');
    const key = `${String(d.profile)}|${endpoint}`;
    let use = uses.get(key);
    if (!use) {
      const kind = kinds.get(key) ?? (endpoint === 'api.anthropic.com' ? 'anthropic' : 'openai-compatible');
      const preset = presetOf({ kind, baseUrl: endpoint === 'api.anthropic.com' ? undefined : endpoint });
      use = {
        profile: String(d.profile ?? ''),
        endpoint,
        access: (d.access as Access) ?? 'unknown',
        preset,
        region: (d.region as Region | undefined) ?? undefined,
        models: [],
        calls: 0,
        firstAt: e.ts,
        lastAt: e.ts,
        notes: [],
        zdrOnlyRequested: false,
      };
      uses.set(key, use);
    }
    for (const m of [d.requestedModel, d.servedModel])
      if (typeof m === 'string' && m && !use.models.includes(m)) use.models.push(m);
    if (e.action !== 'model.request') continue;
    use.calls += 1;
    use.lastAt = e.ts;
    if (d.zdrOnlyRequested) use.zdrOnlyRequested = true;
    const text = String(d.dataPolicy ?? '').trim();
    const note = use.notes.find((n) => n.text === text);
    if (note) note.lastAt = e.ts;
    else use.notes.push({ text, firstAt: e.ts, lastAt: e.ts });
  }
  return [...uses.values()];
}

/** The pages worth copying for a set of models: each known provider's terms and data-handling page, once. */
export function policyUrls(models: ModelUse[]): string[] {
  const urls = models.filter((m) => m.access !== 'private').flatMap((m) => [m.preset.policyUrl, m.preset.termsUrl]);
  return [...new Set(urls.filter((u): u is string => Boolean(u)))];
}

export interface ReportInput {
  project: Project;
  workspace: string;
  members: Member[];
  exportedAt: string;
  exportedBy: string;
  recordSource: string;
  findings: Finding[];
  /** The chronology, in date order. */
  facts: Fact[];
  /** Who's who. */
  people: Person[];
  /** Each review table with how its cells stand; the tables themselves are exported from their tab. */
  reviewTables?: {
    name: string;
    documents: number;
    questions: number;
    confirmed: number;
    proposed: number;
    open: number;
  }[];
  evidence: EvidenceRecord[];
  chats: (Chat | (ChatMeta & { unavailable: string }))[];
  audit: AuditEntry[];
  verification: AuditVerification;
  models: ModelUse[];
  pages: PageSnapshot[];
}

const INPUT_SHOWN = 600;
const RESULT_SHOWN = 400;

const esc = escapeHtml;

/** Where a long conversation was summarized for the model: said plainly, with the summary it was sent from then on. */
function summaryBlock(t: { text: string; model: string; at: string; ledger?: string }): string {
  return `<div class="turn"><div class="who">Summary for the model · ${esc(t.model)} · ${when(t.at)}</div><div class="meta">This session had grown too long to send to the model in full. The model wrote this summary of everything above, and from here it was sent the summary in place of the earlier conversation.</div><div class="said">${esc(t.text)}</div>${t.ledger ? `<div class="meta">Sent with it, from the app's own records, along with every message the reviewer had written, word for word:</div><div class="said">${esc(t.ledger)}</div>` : ''}</div>`;
}

/** One conversation: each message, each reply, and each step the assistant took with what came back. */
function chatArticle(
  c: ReportInput['chats'][number],
  name: (id: string | null | undefined) => string,
  shown = { input: INPUT_SHOWN, result: RESULT_SHOWN },
): string {
  const head = `<h3>${esc(c.title)}</h3><div class="meta">Started ${when(c.createdAt)} by ${esc(name(c.createdBy))}${c.modelLabel ? ` · ${esc(c.modelLabel)}` : ''} · id <span class="mono">${esc(c.id)}</span></div>`;
  if ('unavailable' in c)
    return `<article class="chat">${head}<p><i>This conversation could not be read for the report: ${esc(c.unavailable)}</i></p></article>`;
  const out: string[] = [];
  c.turns.forEach((t, i) => {
    if (t.role === 'summary') out.push(summaryBlock(t));
    if (t.role === 'user')
      out.push(
        `<div class="turn user"><div class="who">${esc(name(t.by))} · ${when(t.at)}</div><div class="said">${esc(t.text)}</div></div>`,
      );
    if (t.role !== 'assistant') return;
    const next = c.turns[i + 1];
    const results = new Map<string, ToolResult>((next?.role === 'tool' ? next.results : []).map((x) => [x.id, x]));
    const steps = t.toolCalls
      .map((call) => {
        const res = results.get(call.id);
        const input = JSON.stringify(call.input ?? {});
        return `<div class="step"><b>${esc(TOOL_LABEL[call.name] ?? call.name)}</b> <span class="mono">${esc(clip(input, shown.input))}</span>
        ${res ? `<div class="result${res.isError ? ' failed' : ''}">${res.isError ? '<b>Failed.</b> ' : ''}${esc(clip(res.content, shown.result).trim())}<div class="meta">${res.content.length > shown.result ? `First ${shown.result} of ${res.content.length.toLocaleString('en-US')} characters returned to the model. ` : ''}SHA-256 of the full result <span class="mono">${sha256Hex(res.content)}</span>${res.images?.length ? ` · ${plural(res.images.length, 'picture')} shown to the model` : ''}</div></div>` : '<div class="meta">No result was recorded for this step.</div>'}</div>`;
      })
      .join('');
    out.push(
      `<div class="turn"><div class="who">AI assistant · ${esc(t.model)} · ${when(t.at)}</div>${t.text ? `<div class="said">${esc(t.text)}</div>` : ''}${t.note ? `<div class="meta">${esc(t.note)}</div>` : ''}${steps}</div>`,
    );
  });
  return `<article class="chat">${head}${out.join('') || '<p><i>No messages.</i></p>'}</article>`;
}

export function reportHtml(r: ReportInput): string {
  const name = (id: string | null | undefined) => r.members.find((m) => m.id === id)?.name ?? id ?? 'unknown';
  const actor = (a: string) =>
    a === 'system'
      ? 'The app'
      : a.startsWith('agent')
        ? `AI assistant${a.includes(':') ? ` (for ${name(a.replace(/^agent:/, ''))})` : ''}`
        : name(a);
  const counts = (s: Finding['status']) => r.findings.filter((f) => f.status === s).length;
  const facts = r.facts;

  const finding = (f: Finding) => `
<article class="finding">
  <h3>${esc(f.title)} <span class="tag ${f.status}">${f.status}</span> <span class="tag">${esc(f.severity)}</span></h3>
  <p>${esc(plainMentions(f.summary))}</p>
  ${f.about ? `<div class="meta">About ${esc(f.about.fileName)} as a whole · SHA-256 <span class="mono">${esc(f.about.sha256)}</span></div>` : ''}
  ${f.citations
    .map(
      (c) => `<blockquote><div class="quote">“${esc(c.quote)}”</div>
    <div class="meta">${esc(c.fileName)} · ${esc(place(c))}${c.ocr ? ' · <b>read by OCR</b>' : ''}${c.version ? ` · version ${esc(c.version)}` : ''}<br>SHA-256 <span class="mono">${esc(c.sha256)}</span></div></blockquote>`,
    )
    .join('')}
  <div class="meta">${f.author ? `Written by ${esc(name(f.author))}` : `Proposed by ${esc(f.proposedBy)}`} on ${when(f.createdAt)}.${f.author && f.citations.length === 0 ? ' A note: no document passage is attached.' : ''}
  ${f.status === 'proposed' ? 'Not yet reviewed by a person.' : `${f.status === 'confirmed' ? 'Confirmed' : 'Rejected'} by ${esc(name(f.reviewedBy))} on ${when(f.reviewedAt)}.`}</div>
</article>`;

  const findings = (['confirmed', 'proposed', 'rejected'] as const)
    .map((status) => {
      const list = r.findings.filter((f) => f.status === status);
      return list.length
        ? `<h2 class="sub">${status[0].toUpperCase()}${status.slice(1)} (${list.length})</h2>${list.map(finding).join('')}`
        : '';
    })
    .join('');

  const evidence = r.evidence
    .map(
      (e) => `<tr>
    <td>${e.derivedFrom ? '↳ ' : ''}${esc(e.name)}<div class="meta">${esc(e.path)} · ${e.size.toLocaleString('en-US')} bytes${e.derivedFrom ? ` · made by the app (${esc(e.derivedFrom.method)})` : ''}</div></td>
    <td class="mono">${esc(e.sha256)}<div class="meta">${e.providerHashVerified === true ? "matches the source's own fingerprint" : e.providerHash ? `source reports ${esc(e.providerHash.algo)}, not recomputed` : 'source gives no fingerprint'}${e.hashConflict ? ' · <b>conflicting fingerprints recorded</b>' : ''}</div></td>
    <td>${esc(e.version ?? '')}<div class="meta">acquired ${when(e.acquiredAt)} by ${esc(actor(e.acquiredBy))}</div></td>
    <td>${e.opened ? `${e.opened.count}×` : '0'}${(e.sentTo ?? []).map((s) => `<div class="meta">${esc(s.profile)} (${esc(s.access)})${s.picture ? ' + picture' : ''}</div>`).join('')}</td>
  </tr>`,
    )
    .join('');

  const model = (m: ModelUse) => {
    const known = m.preset.id !== 'custom';
    const links = [m.preset.policyUrl, m.preset.termsUrl].filter(Boolean) as string[];
    return `
<article class="model">
  <h3>${esc(m.profile)} <span class="tag ${m.access}">${esc(ACCESS_LABEL[m.access])}</span></h3>
  <table class="kv">
    <tr><th>Endpoint</th><td class="mono">${esc(m.endpoint)}</td></tr>
    <tr><th>Models</th><td>${esc(m.models.join(', ') || 'not recorded')}</td></tr>
    <tr><th>Calls in this project</th><td>${m.calls}, from ${when(m.firstAt)} to ${when(m.lastAt)}${m.zdrOnlyRequested ? '. Requests asked for zero-retention hosts only.' : ''}</td></tr>
    <tr><th>Classification</th><td>${esc(ACCESS_TEXT[m.access])}</td></tr>
    ${m.region ? `<tr><th>Processed in</th><td>${esc(REGION_LABEL[m.region])}, as the provider states</td></tr>` : ''}
    <tr><th>Data-handling note</th><td>${m.notes.map((n) => `${n.text ? `“${esc(n.text)}”` : '<i>none recorded</i>'} <span class="meta">in force for calls from ${when(n.firstAt)} to ${when(n.lastAt)}</span>`).join('<br>')}
      <div class="meta">Typed by the workspace owner and written to the log with every call. The app records it; it cannot check that it is true.</div></td></tr>
    ${
      m.access === 'private'
        ? ''
        : known
          ? `
    <tr><th>Provider</th><td>${esc(m.preset.label)}</td></tr>
    <tr><th>The app's summary</th><td>${esc(m.preset.policy)}${m.preset.zdr ? `<br>${esc(ZDR_TEXT[m.preset.zdr])}` : ''}${m.preset.caution ? `<br><b>Caution:</b> ${esc(m.preset.caution)}` : ''}
      <div class="meta">A summary written for the app and last read against the provider's pages in ${esc(POLICIES_REVIEWED)}. It is a starting point, not the provider's own words.</div></td></tr>
    <tr><th>Provider's pages</th><td>${
      links.length
        ? links
            .map((u) => {
              const p = r.pages.find((x) => x.url === u);
              return `<span class="mono">${esc(u)}</span><div class="meta">${p ? (p.ok ? `copied ${when(p.fetchedAt)} · ${p.bytes?.toLocaleString('en-US')} bytes · SHA-256 <span class="mono">${esc(p.sha256)}</span> · text in the appendix` : `could not be copied on ${when(p.fetchedAt)}: ${esc(p.error)}`) : 'not copied'}</div>`;
            })
            .join('')
        : 'The app has no link to a published policy for this provider.'
    }</td></tr>`
          : `
    <tr><th>Provider</th><td>Not one the app recognizes, so it has no summary or policy page for it. Whoever runs this endpoint decides what happens to the data.</td></tr>`
    }
  </table>
</article>`;
  };

  const chat = (c: ReportInput['chats'][number]) => chatArticle(c, name);

  const names: AuditNames = {
    evidence: (id) => r.evidence.find((x) => x.id === id)?.name,
    member: (id) => r.members.find((m) => m.id === id)?.name,
  };
  const audit = r.audit
    .map(
      (e) =>
        // Each entry as a sentence. Its recorded fields are not printed: a model call's run to thousands of characters,
        // and a long review's log printed with them is thousands of pages, more than the print engine will make. They
        // are in the JSON export and in the app, with the whole hash.
        `<tr><td>${e.seq}</td><td>${when(e.ts)}</td><td>${esc(actor(e.actor))}</td><td>${esc(auditActionLabel(e.action))}<div class="mono detail">${esc(e.action)}</div></td><td><div class="what">${esc(describeAudit(e, names))}</div></td><td class="mono">${esc(e.hash.slice(0, 12))}</td></tr>`,
    )
    .join('');

  const copied = r.pages.filter((p) => p.ok);

  return `<!doctype html><html lang="en"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${esc(r.project.name)}: review report</title>
<style>
  @page { size: A4; margin: 18mm 16mm 20mm; }
  body { margin: 0; color: #111; font: 9.5pt/1.5 Georgia, 'Times New Roman', serif; }
  h1 { font-size: 22pt; line-height: 1.15; margin: 0 0 4pt; }
  h2 { font-size: 15pt; margin: 0 0 8pt; padding-bottom: 4pt; border-bottom: 1.2pt solid #1f3a5f; color: #1f3a5f; break-after: avoid; }
  h2.sub { font-size: 11pt; border: 0; color: #111; margin: 14pt 0 6pt; padding: 0; }
  h3 { font-size: 10.5pt; margin: 0 0 3pt; break-after: avoid; }
  section { break-before: page; }
  section.cover { break-before: auto; }
  p { margin: 0 0 6pt; }
  .meta, .who, th, .tag { font-family: Helvetica, Arial, sans-serif; }
  .meta { font-size: 7.5pt; line-height: 1.4; color: #555; overflow-wrap: anywhere; }
  .mono { font-family: Menlo, Consolas, 'Courier New', monospace; font-size: 7.5pt; overflow-wrap: anywhere; }
  .lede { font-size: 10.5pt; color: #333; }
  .tag { display: inline-block; font-size: 7pt; font-weight: normal; padding: 1pt 5pt; border: .6pt solid #777; border-radius: 8pt; vertical-align: 1pt; color: #333; }
  .tag.confirmed, .tag.private { color: #1f6b3f; border-color: #1f6b3f; }
  .tag.proposed, .tag.public, .tag.unknown { color: #8a5a08; border-color: #8a5a08; }
  .tag.rejected { color: #9b2f25; border-color: #9b2f25; }
  table { border-collapse: collapse; width: 100%; }
  th, td { text-align: left; vertical-align: top; padding: 3pt 6pt 3pt 0; border-bottom: .4pt solid #ccc; }
  th { font-size: 7.5pt; color: #444; font-weight: bold; }
  thead th { border-bottom: .8pt solid #111; }
  thead { display: table-header-group; }
  tr { break-inside: avoid; }
  .kv th { width: 26%; }
  .facts td:first-child { width: 30%; font-family: Helvetica, Arial, sans-serif; font-size: 8pt; color: #444; }
  .box { border: .8pt solid #1f3a5f; padding: 8pt 10pt; margin: 12pt 0; break-inside: avoid; }
  .box ol { margin: 4pt 0 0; padding-left: 14pt; }
  .finding, .model { margin-bottom: 14pt; }
  .finding { break-inside: avoid; }
  blockquote { margin: 5pt 0; padding: 5pt 8pt; background: #f1efe8; break-inside: avoid; }
  .quote { font-size: 10pt; }
  .chat { margin-bottom: 16pt; }
  .turn { margin: 7pt 0; padding-top: 5pt; border-top: .4pt solid #ccc; }
  .who { font-size: 7.5pt; color: #444; font-weight: bold; break-after: avoid; }
  .said { white-space: pre-wrap; overflow-wrap: anywhere; }
  .turn.user .said { background: #e9eef6; padding: 4pt 7pt; }
  .step { margin: 4pt 0 4pt 10pt; font-size: 8.5pt; }
  .result { margin-top: 2pt; padding: 3pt 6pt; background: #f6f5f2; white-space: pre-wrap; overflow-wrap: anywhere; font: 7.5pt/1.4 Menlo, Consolas, monospace; }
  .result .meta { white-space: normal; margin-top: 2pt; }
  .result.failed { background: #f7e4e1; }
  .audit { font-size: 7.5pt; table-layout: fixed; }
  .audit td { font-family: Helvetica, Arial, sans-serif; }
  .audit .detail { font-size: 6.5pt; color: #555; }
  .audit .what { margin-bottom: 2px; }
  .page-copy { white-space: pre-wrap; overflow-wrap: anywhere; font-size: 8pt; line-height: 1.4; }
  ${CHRONOLOGY_STYLE}
</style>

<section class="cover">
  <div class="meta">CiteSeal review report</div>
  <h1>${esc(r.project.name)}</h1>
  ${r.project.description ? `<p class="lede">${esc(r.project.description)}</p>` : ''}
  <table class="facts">
    <tr><td>Generated</td><td>${when(r.exportedAt)} by ${esc(r.exportedBy)}</td></tr>
    <tr><td>Workspace</td><td>${esc(r.workspace)}</td></tr>
    <tr><td>Record taken from</td><td>${esc(r.recordSource)}</td></tr>
    <tr><td>Findings</td><td>${counts('confirmed')} confirmed, ${counts('proposed')} proposed, ${counts('rejected')} rejected</td></tr>
    <tr><td>Chronology</td><td>${facts.filter((f) => f.status === 'confirmed').length} confirmed, ${facts.filter((f) => f.status === 'proposed').length} proposed, ${facts.filter((f) => f.status === 'rejected').length} rejected</td></tr>
    <tr><td>Who's who</td><td>${r.people.filter((p) => p.status !== 'rejected' && p.kind === 'person').length} people and ${r.people.filter((p) => p.status !== 'rejected' && p.kind === 'organization').length} organizations, ${r.people.filter((p) => p.status === 'proposed').length} of them proposed</td></tr>
    ${
      r.reviewTables?.length
        ? `<tr><td>Review tables</td><td>${r.reviewTables
            .map(
              (t) =>
                `${esc(t.name)}: ${t.documents} documents × ${t.questions} questions, ${t.confirmed} answers confirmed, ${t.proposed} proposed, ${t.open} still to answer`,
            )
            .join('<br>')}</td></tr>`
        : ''
    }
    <tr><td>Documents acquired</td><td>${r.evidence.length}</td></tr>
    <tr><td>Sessions (conversations)</td><td>${r.chats.length}</td></tr>
    <tr><td>Models used</td><td>${r.models.length ? r.models.map((m) => `${esc(m.profile)} (${esc(ACCESS_LABEL[m.access]).toLowerCase()})`).join(', ') : 'none'}</td></tr>
    <tr><td>Audit entries for this project</td><td>${r.audit.length}</td></tr>
    <tr><td>Audit chain</td><td>${r.verification.ok ? `Intact: all ${r.verification.count} entries of ${r.verification.scope === 'project' ? 'this project’s own chain' : 'the log'} verify.${r.verification.unlinked ? ` ${r.verification.unlinked} of them, written before projects had chains of their own, were each checked against their hash and counted; their order among themselves is not checked.` : ''}` : `<b>Broken</b>${r.verification.brokenAtSeq !== undefined ? ` at entry ${r.verification.brokenAtSeq}` : ''}: ${esc(r.verification.reason ?? 'the chain does not verify')}. Treat entries from there on as unreliable.`}</td></tr>
  </table>
  <div class="box">
    <b>How to read this report</b>
    <ol>
      <li>The assistant is an AI model. It proposes findings, facts for the chronology and entries in who's who; a person confirms or rejects each one. The status of each is shown beside it.</li>
      <li>The app checked each quotation word for word against the stored text of the cited page before the finding, fact or entry was recorded. It did not check that a summary is a fair reading of the quotation, that text read by OCR matches the picture, or that any document is genuine.</li>
      <li>What a provider does with data is the provider's to answer for. This report records the app's dated summary, the owner's own note, and a copy of each provider's published pages taken when the report was made. The app cannot verify a provider's promises.</li>
      <li>Conversations show each step the assistant took and the start of what each step returned, with a SHA-256 of the full result. Documents are not reproduced here.</li>
    </ol>
    <div class="meta" style="margin-top:5pt">When this file is saved, its own SHA-256 is written to the audit log as a <span class="mono">project.export</span> entry. That entry is made after the audit trail below was printed, so it is not in it.</div>
  </div>
</section>

<section>
  <h2>Findings</h2>
  ${r.findings.length ? findings : '<p>No findings have been recorded in this project.</p>'}
</section>

<section>
  <h2>Chronology</h2>
  <p>Dated events, earliest first. A line in italics marks a long stretch with nothing on record: it describes this chronology, not what happened.</p>
  ${chronologyTable(facts, name)}
  ${rejectedFacts(facts, name)}
</section>

<section>
  <h2>Who's who</h2>
  <p>The people and organizations in the documents, by name, with what the documents say they are. Rejected entries are left out.</p>
  ${peopleTable(r.people, facts, name)}
</section>

<section>
  <h2>Documents</h2>
  ${r.evidence.length ? `<table><thead><tr><th style="width:30%">Document</th><th style="width:36%">SHA-256</th><th style="width:22%">Version at source</th><th>Opened · sent to</th></tr></thead><tbody>${evidence}</tbody></table>` : '<p>No documents have been acquired in this project.</p>'}
</section>

<section>
  <h2>Models and data handling</h2>
  <p>Every model that this project's log shows a call to, as recorded when the calls were made.</p>
  ${r.models.length ? r.models.map(model).join('') : '<p>The log shows no model calls in this project.</p>'}
</section>

<section>
  <h2>Sessions</h2>
  <p>Every conversation in this project, oldest first. Answers are shown as the model wrote them.</p>
  ${r.chats.length ? r.chats.map(chat).join('') : '<p>No sessions have been started in this project.</p>'}
</section>

<section>
  <h2>Audit log</h2>
  <p>This project's entries from the append-only log, in order, each said in a sentence. Each entry's hash covers the entry and the hash before it; the first 12 characters are shown. Times are UTC. The fields each entry records, and its whole hash, are in the review's JSON export and in the app's audit log, where the chain can be verified.</p>
  <table class="audit"><thead><tr><th style="width:5%">#</th><th style="width:13%">Time</th><th style="width:12%">Actor</th><th style="width:13%">Action</th><th>What happened</th><th style="width:11%">Hash</th></tr></thead><tbody>${audit}</tbody></table>
</section>

${
  copied.length
    ? `<section>
  <h2>Appendix: providers' pages as copied</h2>
  <p>The main text of each page as the provider's server returned it when this report was made, without menus, page headers and footers. Pages that build themselves with scripts may show little. The fingerprint covers the full response, whether or not all of its text is shown.</p>
  ${copied
    .map(
      (p) => `<article><h3 class="mono">${esc(p.url)}</h3>
    <div class="meta">Copied ${when(p.fetchedAt)}${p.finalUrl && p.finalUrl !== p.url ? ` · redirected to ${esc(p.finalUrl)}` : ''} · ${p.bytes?.toLocaleString('en-US')} bytes · SHA-256 <span class="mono">${esc(p.sha256)}</span>${p.truncated ? ' · the text below is the first part only' : ''}</div>
    <div class="page-copy">${esc(p.text)}</div></article>`,
    )
    .join('<hr>')}
</section>`
    : ''
}
</html>`;
}

export interface ChatExportInput {
  chat: Chat;
  project: Project;
  members: Member[];
  /** The project's evidence records, to name the documents a step refers to. */
  evidence: EvidenceRecord[];
  /** The text of each document the assistant saved, as it was saved, by evidence id, where its copy can be read. */
  saved?: Record<string, string>;
  exportedAt: string;
  exportedBy: string;
}

/**
 * A document the assistant saved, for print: its citations as the document and page, a checked
 * quotation's marked ✓, and a line saying what was checked when it was saved.
 */
function savedDoc(markdown: string): { html: string; checked: string } {
  const cites = savedCitations(markdown);
  const quotations = cites.filter((c) => c.checked).length;
  const links = cites.length - quotations;
  const html = md(rewriteCitations(markdown, (c) => `${c.label}${c.checked ? ' ✓' : ''}`));
  const checked =
    quotations > 0
      ? `Quotations marked ✓ (${quotations}) were found word for word on the page cited when it was saved${links ? `; ${plural(links, 'link')} to a page with no quotation ${links === 1 ? 'was' : 'were'} not checked` : ''}. Nothing else in it was checked.`
      : 'No quotation in it was checked against the documents.';
  return { html, checked };
}

/** Markdown the assistant wrote, as HTML. Any HTML in it is shown as text, never used. */
const safeMarkdown = new Marked({ gfm: true, breaks: true, async: false });
safeMarkdown.use({ renderer: { html: ({ text }: { text: string }) => esc(text) } });
const md = (text: string) => safeMarkdown.parse(text) as string;

/**
 * A string field of a tool result's JSON, read without parsing the whole (it may be cut short). Escapes are read as
 * JSON reads them: a file name in quotes, "a new file named \"x.md\"", comes out whole.
 */
const pick = (text: string, key: string): string | undefined => {
  const raw = new RegExp(`"${key}"\\s*:\\s*"((?:[^"\\\\]|\\\\.){0,600})"`).exec(text)?.[1];
  if (raw === undefined) return undefined;
  try {
    return JSON.parse(`"${raw}"`) as string;
  } catch {
    return raw;
  }
};
const pickNum = (text: string, key: string): number | undefined => {
  const m = new RegExp(`"${key}"\\s*:\\s*(\\d+)`).exec(text);
  return m ? Number(m[1]) : undefined;
};

/** One step in plain words: what the assistant did, to what, and what came of it. */
function stepWords(call: ToolCall, res: ToolResult | undefined, nameOf: (id: string) => string): string {
  const i = (call.input ?? {}) as Record<string, unknown>;
  const names = (v: unknown) => (Array.isArray(v) ? v.map((x) => nameOf(String(x))).join(', ') : '');
  const what: string[] = [];
  if (typeof i.evidence_id === 'string') what.push(nameOf(i.evidence_id));
  if (typeof i.file_id === 'string') what.push(i.file_id.split('/').pop() ?? i.file_id);
  if (Array.isArray(i.evidence_ids)) what.push(names(i.evidence_ids));
  if (typeof i.query === 'string') what.push(`for “${i.query}”`);
  if (typeof i.start_page === 'number') what.push(`from page ${i.start_page}`);
  if (typeof i.title === 'string' && call.name !== 'save_document') what.push(`“${i.title}”`);
  let out = `${TOOL_LABEL[call.name] ?? call.name}${what.length ? ` ${what.join(' ')}` : ''}`;
  if (!res) return `${out}. No result was recorded.`;
  if (res.isError) return `${out}. It did not work: ${clip(res.content.split('\n')[0], 200)}`;
  const total = pickNum(res.content, 'total');
  const unit = pick(res.content, 'unit');
  const hits = pickNum(res.content, 'total_hits_shown') ?? pickNum(res.content, 'pages_matching');
  if (total !== undefined && unit) out += `, ${plural(total, unit)}`;
  else if (hits !== undefined) out += `, ${plural(hits, 'match', 'matches')}`;
  return `${out}.`;
}

/**
 * The page one session is printed from when it is exported on its own, written for a person to read:
 * the messages, the replies, each step in plain words, and any document the assistant saved, laid out.
 * The raw requests and the fingerprint of each result are in a short appendix at the end.
 */
export function chatHtml(r: ChatExportInput): string {
  const name = (id: string | null | undefined) => r.members.find((m) => m.id === id)?.name ?? id ?? 'unknown';
  const nameOf = (id: string) => r.evidence.find((e) => e.id === id)?.name ?? 'a document';
  const appendix: string[] = [];
  const body: string[] = [];
  r.chat.turns.forEach((t, n) => {
    if (t.role === 'summary') body.push(summaryBlock(t));
    if (t.role === 'user')
      body.push(
        `<div class="turn user"><div class="who">${esc(name(t.by))} · ${when(t.at)}</div><div class="said">${esc(t.text)}</div></div>`,
      );
    if (t.role !== 'assistant') return;
    const next = r.chat.turns[n + 1];
    const results = new Map<string, ToolResult>((next?.role === 'tool' ? next.results : []).map((x) => [x.id, x]));
    const steps = t.toolCalls
      .map((call) => {
        const res = results.get(call.id);
        appendix.push(
          `<tr><td>${appendix.length + 1}</td><td>${esc(TOOL_LABEL[call.name] ?? call.name)}</td><td class="mono">${esc(clip(JSON.stringify(call.input ?? {}), 300))}</td><td class="mono">${res ? esc(sha256Hex(res.content)) : '—'}</td></tr>`,
        );
        const line = `<li>${esc(stepWords(call, res, nameOf))} <span class="ref">[${appendix.length}]</span></li>`;
        if (call.name !== 'save_document' || !res || res.isError) return line;
        const i = (call.input ?? {}) as { title?: string; markdown?: string };
        const where = pick(res.content, 'saved_in');
        const id = pick(res.content, 'evidence_id');
        const doc = savedDoc((id && r.saved?.[id]) ?? i.markdown ?? '');
        return `${line}<li class="saved"><div class="saved-head">Saved document: ${esc(pick(res.content, 'name') ?? i.title ?? '')}${where ? `<div class="meta">Saved as ${esc(where)}</div>` : ''}<div class="meta">${esc(doc.checked)}</div></div><div class="doc">${doc.html}</div></li>`;
      })
      .join('');
    body.push(
      `<div class="turn"><div class="who">AI assistant · ${esc(t.model)} · ${when(t.at)}</div>${t.text ? `<div class="reply">${md(plainTools(t.text))}</div>` : ''}${t.note ? `<div class="meta">${esc(t.note)}</div>` : ''}${steps ? `<ol class="steps">${steps}</ol>` : ''}</div>`,
    );
  });
  const messages = r.chat.turns.filter((t) => t.role !== 'tool' && t.role !== 'summary').length;
  return `<!doctype html><html lang="en"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${esc(r.chat.title)}: session</title>
<style>
  @page { size: A4; margin: 18mm 16mm 20mm; }
  body { margin: 0; color: #111; font: 10pt/1.5 Georgia, 'Times New Roman', serif; }
  h1 { font-size: 18pt; line-height: 1.15; margin: 0 0 4pt; }
  h2 { font-size: 12pt; margin: 18pt 0 6pt; break-before: page; }
  p { margin: 0 0 6pt; }
  .meta, .who, th, .ref, .steps { font-family: Helvetica, Arial, sans-serif; }
  .meta { font-size: 7.5pt; color: #555; overflow-wrap: anywhere; }
  .mono { font-family: Menlo, Consolas, monospace; font-size: 6.5pt; overflow-wrap: anywhere; }
  table { border-collapse: collapse; width: 100%; margin: 6pt 0; }
  th, td { text-align: left; vertical-align: top; padding: 3pt 6pt 3pt 0; border-bottom: .4pt solid #ccc; }
  th { font-size: 7.5pt; color: #444; }
  .facts th { width: 22%; }
  .turn { margin: 8pt 0; padding-top: 6pt; border-top: .4pt solid #ccc; }
  .who { font-size: 7.5pt; color: #444; font-weight: bold; break-after: avoid; }
  .said { white-space: pre-wrap; overflow-wrap: anywhere; background: #e9eef6; padding: 4pt 7pt; }
  .reply table, .doc table { font-size: 9pt; }
  .reply th, .doc th { font-size: 8.5pt; border-bottom: .8pt solid #111; }
  .steps { font-size: 8.5pt; color: #333; margin: 4pt 0; padding-left: 14pt; }
  .ref { font-size: 6.5pt; color: #888; }
  .saved { list-style: none; margin: 6pt 0 6pt -14pt; }
  .saved-head { font-weight: bold; }
  .doc { border: .6pt solid #999; padding: 6pt 10pt; margin-top: 3pt; font: 10pt/1.5 Georgia, serif; color: #111; }
  /* Headings written by the assistant, in an answer or a saved document, flow with the text: only the export's own
     sections start a page, or a document with a heading every few lines leaves pages nearly empty. */
  .doc h1 { font-size: 14pt; margin: 4pt 0 6pt; }
  .doc h2, .doc h3, .reply h2, .reply h3 { break-before: auto; break-after: avoid; margin: 12pt 0 4pt; }
  .doc h2, .reply h2 { font-size: 11.5pt; }
  .doc h3, .reply h3 { font-size: 10.5pt; }
  .appendix td { font-size: 7.5pt; }
</style>
<h1>${esc(r.chat.title)}</h1>
<table class="facts">
  <tr><th>Project</th><td>${esc(r.project.name)}</td></tr>
  <tr><th>Started</th><td>${when(r.chat.createdAt)} by ${esc(name(r.chat.createdBy))}</td></tr>
  <tr><th>Contents</th><td>${messages} messages and replies, ${plural(appendix.length, 'step')} by the assistant</td></tr>
  <tr><th>Exported</th><td>${when(r.exportedAt)} by ${esc(r.exportedBy)}</td></tr>
</table>
<p class="meta">What the assistant writes is its own reading of the documents. Findings recorded in the project, with quotes checked word for word, are the record.</p>
${body.join('') || '<p><i>No messages.</i></p>'}
${
  appendix.length
    ? `<h2>Appendix: the steps as recorded</h2>
<p class="meta">Each step's number matches the one in brackets above. The request is what the assistant sent, shortened; the fingerprint (SHA-256) is of the whole result it received, and can be checked against the project's audit log.</p>
<table class="appendix"><thead><tr><th style="width:5%">#</th><th style="width:18%">Step</th><th>Request</th><th style="width:30%">Result fingerprint</th></tr></thead><tbody>${appendix.join('')}</tbody></table>`
    : ''
}
</html>`;
}
