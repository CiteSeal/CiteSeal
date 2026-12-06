import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FileIndex, FileNote, Project } from '../../shared/types';
import { api, onProjectChanged } from './api';
import { tally } from './fileFilters';
import type { Ctx } from './App';
import { BatchList } from './Transcribe';
import { count, Empty, errorText, Icon, Loading, TabList } from './ui';
import { FileGraph } from './FilesGraph';
import { FileList } from './FilesList';
import { FileSearch } from './FilesSearch';
import { FileTimeline } from './FilesTimeline';
import { LABEL_PROMPT, type FilesProps } from './filesShared';
import { type BarSlots, TabBar } from './TabBar';

/**
 * The project's files as the reviewers have labeled them: a list to sort and edit, a graph of
 * which files relate to which, and a timeline by the date each document was written.
 */

const SHOWN = ['List', 'Graph', 'Timeline'] as const;

const VIEW_ICONS = { List: 'list', Graph: 'graph', Timeline: 'timeline' } as const;

type View = 'Search' | 'List' | 'Graph' | 'Timeline';

export function FilesTab({
  ctx,
  project,
  readOnly,
  openDocument,
  search,
  ask,
  goReview,
}: {
  ctx: Ctx;
  project: Project;
  readOnly: boolean;
  openDocument(evidenceId: string, page?: number): void;
  /** Words to search the documents for, from the app-wide search. */
  search?: { query?: string; n: number } | null;
  ask?(draft: string): void;
  /** Opens the Review tab at a table's cell. */
  goReview?(where: { tableId: string; cell: { columnId: string; rowKey: string } }): void;
}) {
  const [index, setIndex] = useState<FileIndex | null>(null);
  /** Why the list could not be read, when it could not: said in place of a wait that would never end. */
  const [failed, setFailed] = useState<string | null>(null);
  const [view, setView] = useState<View | null>(search?.query ? 'Search' : null);
  useEffect(() => {
    if (search?.query) setView('Search');
  }, [search]);
  const load = useCallback(
    () =>
      void api
        .listFileIndex(project.id)
        .then((got) => {
          setIndex(got);
          setFailed(null);
        })
        .catch((err) => setFailed(errorText(err))),
    [project.id],
  );
  useEffect(load, [load]);
  // A teammate's or the assistant's new labels show without leaving the tab.
  useEffect(() => onProjectChanged(project.id, ['project', 'files'], load), [project.id, load]);
  /** Open a labeled file on the review screen. It is acquired first if nobody has opened it yet. */
  const [opening, setOpening] = useState<string | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  /** The places on the bar each view fills with its own filter, count and filter panel. */
  const [slots, setSlots] = useState<BarSlots>({});
  // One ref callback per place, made once: a new callback each render would be called again and set the slots anew.
  const slotRefs = useMemo(() => {
    const set = (k: keyof BarSlots) => (el: HTMLElement | null) =>
      setSlots((s) => (s[k] === el ? s : { ...s, [k]: el }));
    return { search: set('search'), facets: set('facets'), count: set('count'), panel: set('panel') };
  }, []);
  const slot = (k: keyof BarSlots) => slotRefs[k];
  const openFile = useCallback(
    async (f: FileNote, newWindow?: boolean) => {
      setOpening(f.key);
      try {
        const id = await api.openSourceFile(project.id, f.sourceId, f.fileRef);
        if (newWindow) await api.openDocumentWindow(project.id, id);
        else openDocument(id);
      } catch (err) {
        ctx.notify(errorText(err));
      }
      setOpening(null);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- opening a file does not depend on the identity of the helpers it calls
    [project.id],
  );
  if (!index && failed)
    return (
      <Empty
        icon="folder"
        title="The files could not be listed"
        action={
          <button
            className="primary"
            onClick={() => {
              setFailed(null);
              load();
            }}
          >
            Try again
          </button>
        }
      >
        {failed}
      </Empty>
    );
  if (!index) return <Loading label="Loading files…" />;
  const files: FilesProps = {
    index,
    openFile,
    openRecord: openDocument,
    opening,
    target,
    showInList: (key) => {
      setTarget(key);
      setView('List');
    },
  };
  const listed = index.files.length + index.others.length + index.derived.length;
  /** Plain-text copies of other files, counted apart from the files (see FilesList). */
  const copies = index.textCopies?.length ?? 0;
  // With no files found at all, searching is the useful place to start.
  const shown = view ?? (listed === 0 ? 'Search' : 'List');
  return (
    <div className="tab-frame files-tab">
      <TabBar
        search={<div ref={slot('search')} className="tab-bar-portal" />}
        facets={<div ref={slot('facets')} className="tab-bar-portal" />}
        tools={
          <>
            <button
              className={`icon-btn${shown === 'Search' ? ' active' : ''}`}
              aria-pressed={shown === 'Search'}
              aria-label="Search every document"
              title="Search every document"
              onClick={() => setView('Search')}
            >
              <Icon name="search" />
            </button>
            <TabList
              label="View"
              className="segmented icons"
              tabs={SHOWN}
              value={shown === 'Search' ? 'List' : shown}
              icons={VIEW_ICONS}
              onChange={setView}
            />
          </>
        }
        count={
          <>
            <span ref={slot('count')} className="tab-bar-portal" />
            {listed === 0
              ? 'Search every document in the project, or ask the assistant to label and link the files.'
              : shown === 'Graph'
                ? copies > 0
                  ? `${count(listed - copies, 'file', 'files')} · ${count(copies, 'text copy', 'text copies')}`
                  : count(listed, 'file', 'files')
                : null}
          </>
        }
        panel={<div ref={slot('panel')} className="tab-bar-portal" />}
      />
      {/* The bar above stays put; only what is under it scrolls. */}
      <div className="scroll tab-scroll stack files-body">
        {/* Transcripts sent as a batch: shown only while one is waiting or has ended without being put away. */}
        <BatchList ctx={ctx} project={project} onSaved={load} openDocument={openDocument} />
        {shown === 'Search' && (
          <FileSearch
            ctx={ctx}
            project={project}
            readOnly={readOnly}
            openDocument={openDocument}
            goReview={goReview}
            initial={search}
            slot={slots.search ?? null}
            files={files}
            suggestions={tally(index.files.flatMap((f) => f.tags))
              .slice(0, 6)
              .map(([t]) => t)}
          />
        )}
        {shown === 'List' && listed === 0 && (
          <Empty icon="folder" title="No files found">
            {project.sources.length === 0
              ? 'Add a folder under Sources first.'
              : "The project's folders are empty, or could not be read from this computer."}
          </Empty>
        )}
        {(shown === 'Graph' || shown === 'Timeline') && index.files.length === 0 && (
          <Empty
            icon="area"
            title="No files labeled yet"
            action={
              ask && (
                <button className="primary" onClick={() => ask(LABEL_PROMPT)}>
                  Ask the assistant to label them
                </button>
              )
            }
          >
            Once the assistant has labeled the files with a category, a language and the date each was written, they
            appear here as a graph and a timeline.
          </Empty>
        )}
        {shown === 'List' && listed > 0 && (
          <FileList ctx={ctx} project={project} files={files} readOnly={readOnly} reload={load} slots={slots} />
        )}
        {shown === 'Graph' && index.files.length > 0 && (
          <FileGraph ctx={ctx} project={project} files={files} readOnly={readOnly} reload={load} />
        )}
        {shown === 'Timeline' && index.files.length > 0 && <FileTimeline files={files} slots={slots} />}
      </div>
    </div>
  );
}
