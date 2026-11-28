import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import type { ChatMeta, EvidenceRecord, Finding } from '../../shared/types';
import { api } from './api';
import type { Ctx } from './App';
import type { ProjectTab } from './Project';
import type { Section } from './Settings';
import { Icon, type IconName } from './ui';

/** Where a search result takes the app. */
export type Destination =
  | { kind: 'home' }
  | { kind: 'new-project' }
  | { kind: 'settings'; section: Section }
  | { kind: 'project'; projectId: string; tab?: ProjectTab; chatId?: string; findingId?: string; evidenceId?: string; query?: string };

export const IS_MAC = /mac/i.test(navigator.platform);
export const MOD = IS_MAC ? '⌘' : 'Ctrl+';

interface Row {
  id: string;
  group: 'Go to' | 'Projects' | 'Reviews' | 'Findings' | 'Documents' | 'People' | 'Inside documents';
  icon: IconName;
  title: string;
  /** Shown beside the title, and searched along with it. */
  sub?: string;
  /** Searched but not shown. */
  more?: string;
  to: Destination;
  /** Listed only when something has been typed. */
  typedOnly?: boolean;
}

interface Loaded { chats: ChatMeta[]; findings: Finding[]; evidence: EvidenceRecord[] }

const GROUPS: Row['group'][] = ['Go to', 'Projects', 'Reviews', 'Findings', 'Documents', 'People', 'Inside documents'];
const PER_GROUP = 6;

/**
 * Search over what the app already knows: projects, reviews, findings, the documents on record,
 * people and settings. It does not read inside documents; it offers to take the words to the
 * project's document search instead, because that search records what it reads as evidence.
 */
export function Palette({ ctx, currentProjectId, canCreate, onClose, go }: {
  ctx: Ctx; currentProjectId: string | null; canCreate: boolean; onClose(): void; go(to: Destination): void;
}) {
  const { projects, workspace } = ctx.state;
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    return () => before?.focus?.();
  }, []);

  const projectIds = projects.map((p) => p.id).join(',');
  useEffect(() => {
    let live = true;
    const each = <T,>(load: (id: string) => Promise<T[]>) =>
      Promise.all(projectIds.split(',').filter(Boolean).map((id) => load(id).catch(() => [] as T[]))).then((lists) => lists.flat());
    void Promise.all([each(api.listChats), each(api.listFindings), each(api.listEvidence)]).then(([chats, findings, evidence]) => {
      if (live) setLoaded({ chats, findings, evidence });
    });
    return () => { live = false; };
  }, [projectIds]);

  const rows = useMemo<Row[]>(() => {
    const projectName = (id: string) => projects.find((p) => p.id === id)?.name ?? '';
    const out: Row[] = [
      { id: 'home', group: 'Go to', icon: 'home', title: 'Home', to: { kind: 'home' } },
      ...(canCreate ? [{ id: 'new', group: 'Go to', icon: 'plus', title: 'New project', to: { kind: 'new-project' } } satisfies Row] : []),
      ...(['AI models', 'Cloud storage', 'Workspace server', 'Team'] as const).map((section): Row => ({
        id: `settings-${section}`, group: 'Go to', icon: 'gear', title: `Settings: ${section}`, to: { kind: 'settings', section },
      })),
      ...projects.map((p): Row => ({
        id: `p-${p.id}`, group: 'Projects', icon: 'folder', title: p.name, more: p.description,
        sub: `${p.sources.length} source${p.sources.length === 1 ? '' : 's'}`, to: { kind: 'project', projectId: p.id },
      })),
      ...workspace.members.map((m): Row => ({
        id: `m-${m.id}`, group: 'People', icon: 'user', title: m.name || m.email, sub: m.role, more: m.email, typedOnly: true,
        to: { kind: 'settings', section: 'Team' },
      })),
    ];
    for (const c of loaded?.chats ?? []) {
      out.push({ id: `c-${c.id}`, group: 'Reviews', icon: 'chat', title: c.title, sub: projectName(c.projectId), typedOnly: true, to: { kind: 'project', projectId: c.projectId, tab: 'Review', chatId: c.id } });
    }
    for (const f of loaded?.findings ?? []) {
      out.push({
        id: `f-${f.id}`, group: 'Findings', icon: 'shield', title: f.title, sub: `${f.status} · ${projectName(f.projectId)}`, typedOnly: true,
        more: `${f.summary} ${f.severity} ${f.citations.map((c) => c.quote).join(' ')}`,
        to: { kind: 'project', projectId: f.projectId, tab: 'Findings', findingId: f.id },
      });
    }
    for (const e of loaded?.evidence ?? []) {
      out.push({ id: `e-${e.id}`, group: 'Documents', icon: 'file', title: e.name, sub: projectName(e.projectId), more: e.path, typedOnly: true, to: { kind: 'project', projectId: e.projectId, tab: 'Evidence', evidenceId: e.id } });
    }
    return out;
  }, [projects, workspace.members, loaded, canCreate]);

  const shown = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const scored: { row: Row; score: number }[] = [];
    for (const row of rows) {
      if (words.length === 0) {
        if (!row.typedOnly) scored.push({ row, score: 0 });
        continue;
      }
      const title = row.title.toLowerCase();
      const rest = `${row.sub ?? ''} ${row.more ?? ''}`.toLowerCase();
      if (!words.every((w) => title.includes(w) || rest.includes(w))) continue;
      const inTitle = words.filter((w) => title.includes(w)).length;
      scored.push({ row, score: (title.startsWith(words[0]) ? 4 : 0) + inTitle * 2 + (row.to.kind === 'project' && row.to.projectId === currentProjectId ? 1 : 0) });
    }
    const result: Row[] = [];
    for (const group of GROUPS) {
      result.push(...scored.filter((s) => s.row.group === group).sort((a, b) => b.score - a.score).slice(0, PER_GROUP).map((s) => s.row));
    }
    if (words.length > 0) {
      // The open project first; with none open, every project that has documents (a few at most).
      const inside = projects.filter((p) => p.sources.length > 0 && (currentProjectId ? p.id === currentProjectId : true)).slice(0, 4);
      for (const p of inside) {
        result.push({ id: `s-${p.id}`, group: 'Inside documents', icon: 'search', title: `Search the documents of ${p.name} for “${query.trim()}”`, to: { kind: 'project', projectId: p.id, tab: 'Files', query: query.trim() } });
      }
    }
    return result;
  }, [rows, query, projects, currentProjectId]);

  useEffect(() => setAt(0), [query]);
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [at, shown]);

  const pick = (row: Row | undefined) => {
    if (!row) return;
    onClose();
    go(row.to);
  };
  const keys = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setAt((i) => Math.min(i + 1, shown.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((i) => Math.max(i - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); pick(shown[at]); }
    else if (e.key === 'Tab') e.preventDefault(); // the field is the only stop; the arrows move through the results
  };

  return (
    <div className="overlay palette-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Search" onKeyDown={keys}>
        <div className="palette-field">
          <Icon name="search" />
          <input
            autoFocus value={query} onChange={(e) => setQuery(e.target.value)}
            placeholder="Search projects, reviews, findings, documents, people and settings"
            role="combobox" aria-expanded="true" aria-controls="palette-results" aria-autocomplete="list"
            aria-activedescendant={shown[at] ? `palette-${shown[at].id}` : undefined} aria-label="Search"
          />
          <kbd>esc</kbd>
        </div>
        <div className="palette-results" id="palette-results" role="listbox" aria-label="Results" ref={list}>
          {shown.length === 0 && (
            <div className="muted palette-none">{loaded ? 'Nothing matches.' : 'Looking…'}</div>
          )}
          {shown.map((row, i) => (
            <div key={row.id}>
              {(i === 0 || shown[i - 1].group !== row.group) && <div className="palette-group" role="presentation">{row.group}</div>}
              <div
                id={`palette-${row.id}`} role="option" aria-selected={i === at} className={`palette-row${i === at ? ' active' : ''}`}
                onMouseMove={() => setAt(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(row)}
              >
                <Icon name={row.icon} />
                <span className="palette-title">{row.title}</span>
                {row.sub && <span className="palette-sub">{row.sub}</span>}
              </div>
            </div>
          ))}
        </div>
        <div className="palette-foot">
          <span><kbd>↑</kbd><kbd>↓</kbd> to move</span>
          <span><kbd>↵</kbd> to open</span>
          {query.trim() !== '' && !loaded && <span>Still loading reviews, findings and documents…</span>}
        </div>
      </div>
    </div>
  );
}
