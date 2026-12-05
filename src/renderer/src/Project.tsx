import { useEffect, useState } from 'react';
import { currentMember } from './derived';
import { type Project } from '../../shared/types';
import type { Ctx } from './App';
import { ReviewTab } from './Chat';
import { FilesTab } from './Files';
import { DocumentViewer } from './Viewer';
import type { Section } from './Settings';
import { fmtDate, TabList } from './ui';
import { AuditTab } from './ProjectAudit';
import { CrossChecksTab } from './ProjectCrossChecks';
import { FindingsTab } from './ProjectFindings';
import { ChronologyTab } from './ProjectChronology';
import { PeopleViews } from './Communications';
import { ReviewTablesTab } from './ProjectReviewTables';
import { HighlightsTab } from './ProjectHighlights';
import { ProjectMenu } from './ProjectMenu';
import { SourcesTab } from './ProjectSources';
import { TeamTab } from './ProjectTeam';
import { ProjectSettingsTab } from './ProjectSettings';
import { useProjectWork } from './useSessions';

// The Evidence tab is set aside for now: its transcribe button is in the document viewer, its batch list on the
// Files tab, its fingerprint check in the project menu and its sealed-copy setting under Settings › Cloud storage.
const TABS = [
  'Sessions',
  'Files',
  'Highlights',
  'Findings',
  'Chronology',
  'Review',
  'People',
  'Sources',
  'Team',
  'Automated checks',
  'Audit',
  'Settings',
] as const;

export type Tab = (typeof TABS)[number];

export type ProjectTab = Tab;

/** The session an assistant is at work in, for an empty screen to point to instead of asking for a second build. */
export interface Working {
  title: string;
  open(): void;
}

/** A place inside a project to go to, from a search result. `n` changes each time, so the same place can be asked for twice. */
export interface Jump {
  tab?: Tab;
  chatId?: string;
  findingId?: string;
  factId?: string;
  /** The Chronology tab filtered to someone, by any of their names. */
  person?: string;
  personId?: string;
  evidenceId?: string;
  /** A review table, and a cell of it, to open. */
  tableId?: string;
  cell?: { columnId: string; rowKey: string };
  query?: string;
  draft?: string;
  n: number;
}

export function ProjectView({
  ctx,
  project,
  openSettings,
  jump,
}: {
  ctx: Ctx;
  project: Project;
  openSettings(at: Section): void;
  jump: Jump | null;
}) {
  const [tab, setTab] = useState<Tab>(jump?.tab ?? (project.sources.length === 0 ? 'Sources' : 'Sessions'));
  /** The jump still being acted on. Dropped when the person picks a tab themselves, so coming back to a tab does not repeat it. */
  const [pending, setPending] = useState<Jump | null>(jump);
  /** The document open in the viewer, over whichever tab is showing. */
  const [viewing, setViewing] = useState<{ evidenceId: string; page?: number; quote?: string } | null>(null);
  /** With the quoted words, a passage of a speech transcript opens its recording at the moment they were said. */
  const openDocument = (evidenceId: string, page?: number, quote?: string) => setViewing({ evidenceId, page, quote });
  /** Counts each time the document screen is closed, so lists of what was marked in it are read again. */
  const [closedViewer, setClosedViewer] = useState(0);
  useEffect(() => setViewing(null), [project.id]);
  useEffect(() => {
    if (!jump) return;
    setPending(jump);
    if (jump.tab) setTab(jump.tab);
    setViewing(jump.evidenceId ? { evidenceId: jump.evidenceId } : null);
  }, [jump]);
  // An assistant at work in a session: the screens it adds to say so, and read their lists again as it saves each step.
  const work = useProjectWork(project.id);
  const busy = work.working;
  const working = busy
    ? {
        title: busy.title,
        open: () => {
          setTab('Sessions');
          setPending({ chatId: busy.id, n: Date.now() });
        },
      }
    : undefined;
  const openSession = (chatId: string) => {
    setTab('Sessions');
    setPending({ chatId, n: Date.now() });
  };
  const me = currentMember(ctx.state.workspace);
  // A project moved into a team workspace stays here as it was, for the record.
  const readOnly = me?.role === 'viewer' || Boolean(project.movedTo);
  /** An empty screen's suggestion: a new session with the request written in, for the person to send or change. */
  const ask = readOnly
    ? undefined
    : (draft: string) => {
        setTab('Sessions');
        setPending({ draft, n: Date.now() });
      };

  return (
    <div className="project">
      {viewing && (
        <DocumentViewer
          ctx={ctx}
          project={project}
          evidenceId={viewing.evidenceId}
          page={viewing.page}
          quote={viewing.quote}
          readOnly={readOnly}
          onClose={() => {
            setViewing(null);
            setClosedViewer((n) => n + 1);
          }}
          onOpen={openDocument}
        />
      )}
      {/* While a document is open over the project, the project underneath is out of reach of the keyboard and screen readers. */}
      <div className="project-under" inert={viewing !== null}>
        {project.movedTo && (
          <div className="banner">
            Moved to {project.movedTo.team} on {fmtDate(project.movedTo.at)}. This is the record kept on this computer
            of the project as it was; it cannot be changed. Work on it continues in the team workspace.
          </div>
        )}
        {project.keyState === 'waiting' && (
          <div className="banner">
            This project has been shared with you, but this computer does not have its key yet. It arrives when a
            teammate who already has the project verifies this computer (they will ask you for the code under Settings ›
            Workspace server) and next opens the app.
          </div>
        )}
        {project.keyState === 'unverified' && (
          <div className="banner">
            This project's key came from {project.keyFrom ?? 'a teammate'}'s computer, which you have not verified.
            Until you do, you are trusting the server that the computer is really theirs. Compare codes with them under
            Settings › Team.
          </div>
        )}
        <header className="project-head">
          <div>
            <div className="title-row">
              {ctx.lead}
              <h1 className="display">{project.name}</h1>
            </div>
            {project.description && <p className="muted">{project.description}</p>}
          </div>
          <ProjectMenu ctx={ctx} project={project} />
        </header>
        <TabList
          label="Project sections"
          className="tabs"
          tabs={TABS}
          value={tab}
          onChange={(t) => {
            setTab(t);
            setPending(null);
          }}
        />
        <div className="tab-body">
          {tab === 'Sessions' && (
            <ReviewTab
              ctx={ctx}
              project={project}
              readOnly={readOnly}
              openSettings={openSettings}
              goSources={() => setTab('Sources')}
              open={pending?.chatId || pending?.draft ? pending : null}
              openDocument={openDocument}
            />
          )}
          {tab === 'Automated checks' && <CrossChecksTab ctx={ctx} project={project} openDocument={openDocument} />}
          {tab === 'Settings' && (
            <ProjectSettingsTab ctx={ctx} project={project} readOnly={readOnly} openSettings={openSettings} />
          )}
          {tab === 'Highlights' && (
            <HighlightsTab
              ctx={ctx}
              project={project}
              openDocument={openDocument}
              changed={closedViewer}
              goFiles={() => setTab('Files')}
            />
          )}
          {tab === 'Findings' && (
            <FindingsTab
              ctx={ctx}
              project={project}
              readOnly={readOnly}
              openDocument={openDocument}
              openSession={openSession}
              changed={work.saved}
              focus={pending?.findingId ? pending : null}
            />
          )}
          {tab === 'Review' && (
            <ReviewTablesTab
              ctx={ctx}
              project={project}
              readOnly={readOnly}
              openDocument={openDocument}
              ask={ask}
              focus={pending?.tableId ? pending : null}
            />
          )}
          {tab === 'Chronology' && (
            <ChronologyTab
              ctx={ctx}
              project={project}
              readOnly={readOnly}
              openDocument={openDocument}
              focus={pending?.factId || pending?.person ? pending : null}
              changed={closedViewer + work.saved}
              ask={ask}
              working={working}
              openSession={openSession}
            />
          )}
          {tab === 'People' && (
            <PeopleViews
              ctx={ctx}
              project={project}
              readOnly={readOnly}
              openDocument={openDocument}
              focus={pending?.personId ? pending : null}
              goChronology={(where) => {
                setTab('Chronology');
                setPending({ ...where, n: Date.now() });
              }}
              ask={ask}
              changed={work.saved}
              working={working}
            />
          )}
          {tab === 'Files' && (
            <FilesTab
              ctx={ctx}
              project={project}
              readOnly={readOnly}
              openDocument={openDocument}
              search={pending?.query ? pending : null}
              ask={ask}
              goReview={(where) => {
                setTab('Review');
                setPending({ ...where, n: Date.now() });
              }}
            />
          )}
          {tab === 'Sources' && (
            <SourcesTab ctx={ctx} project={project} readOnly={readOnly} openDocument={openDocument} />
          )}
          {tab === 'Audit' && <AuditTab ctx={ctx} project={project} />}
          {tab === 'Team' && <TeamTab ctx={ctx} project={project} openSettings={openSettings} />}
        </div>
      </div>
    </div>
  );
}
