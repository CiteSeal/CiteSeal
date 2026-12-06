import { useCallback, useEffect, useState } from 'react';
import { CLOUD_LABEL, type CloudEntry, type SourceProvider } from '../../shared/types';
import { api } from './api';
import type { Ctx } from './App';
import { errorText, fmtSize, Icon, Loading, Modal } from './ui';
import { Picker } from './Picker';

export interface FolderChoice {
  connectionId: string;
  /** null means the whole drive. */
  folder: CloudEntry | null;
}

/** Browse a connected account. The folder currently open is the choice. */
export function FolderBrowser({
  ctx,
  onChange,
  only,
}: {
  ctx: Ctx;
  onChange(choice: FolderChoice): void;
  /** Offer only the accounts of this provider. */
  only?: SourceProvider;
}) {
  const connections = only ? ctx.state.connections.filter((c) => c.provider === only) : ctx.state.connections;
  const [connectionId, setConnectionId] = useState(connections[0]?.id ?? '');
  const [trail, setTrail] = useState<CloudEntry[]>([]);
  const [entries, setEntries] = useState<CloudEntry[] | null>(null);
  const [cursor, setCursor] = useState<string | undefined>();
  const [error, setError] = useState<string | null>(null);
  const current = trail[trail.length - 1] ?? null;

  const load = useCallback(
    async (more?: string) => {
      if (!connectionId) return;
      setError(null);
      if (!more) setEntries(null);
      try {
        const page = await api.listCloudFolder(connectionId, current?.ref ?? null, more);
        setEntries((prev) => (more && prev ? [...prev, ...page.entries] : page.entries));
        setCursor(page.nextCursor);
      } catch (err) {
        setError(errorText(err));
        setEntries([]);
      }
    },
    [connectionId, current?.ref],
  );

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    onChange({ connectionId, folder: current });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reports the folder when it changes, not each time the callback's identity does
  }, [connectionId, current?.ref]);

  const folders = (entries ?? []).filter((e) => e.kind === 'folder');
  const files = (entries ?? []).filter((e) => e.kind === 'file');
  return (
    <div className="stack tight">
      {connections.length > 1 && (
        <Picker
          value={connectionId}
          onChange={(v) => {
            setConnectionId(v);
            setTrail([]);
          }}
          aria-label="Cloud account"
        >
          {connections.map((c) => (
            <option key={c.id} value={c.id}>
              {CLOUD_LABEL[c.provider]} · {c.label}
            </option>
          ))}
        </Picker>
      )}
      <div className="browser">
        <div className="crumbs">
          <button className="link" onClick={() => setTrail([])}>
            {CLOUD_LABEL[connections.find((c) => c.id === connectionId)?.provider ?? 'dropbox']}
          </button>
          {trail.map((t, i) => (
            <span key={t.ref}>
              <Icon name="chevron" size={12} />
              <button className="link" onClick={() => setTrail(trail.slice(0, i + 1))}>
                {t.name}
              </button>
            </span>
          ))}
        </div>
        <div className="browser-list">
          {entries === null && <Loading compact label="Reading the folder…" />}
          {error && (
            <div className="banner bad" role="alert">
              {error}
            </div>
          )}
          {folders.map((e) => (
            <button key={e.ref} className="browser-row" onClick={() => setTrail([...trail, e])}>
              <span className="row">
                <Icon name="folder" /> {e.name}
              </span>
              <Icon name="chevron" size={14} />
            </button>
          ))}
          {files.map((e) => (
            <div key={e.ref} className="browser-row file">
              <span className="row">
                <Icon name="file" /> {e.name}
              </span>
              <span>{fmtSize(e.size)}</span>
            </div>
          ))}
          {entries !== null && !error && entries.length === 0 && <div className="muted pad">This folder is empty.</div>}
          {cursor && (
            <button className="link pad" onClick={() => void load(cursor)}>
              Load more
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function describeChoice(ctx: Ctx, choice: FolderChoice | null): string {
  if (!choice) return '';
  const conn = ctx.state.connections.find((c) => c.id === choice.connectionId);
  const where = conn ? CLOUD_LABEL[conn.provider] : 'the drive';
  return choice.folder ? `${where} › ${choice.folder.path}` : `everything in ${where}`;
}

export function FolderPickerModal(props: { ctx: Ctx; onClose(): void; onPick(choice: FolderChoice): void }) {
  const [choice, setChoice] = useState<FolderChoice | null>(null);
  return (
    <Modal title="Add a cloud folder" onClose={props.onClose} wide>
      <p className="muted">Open the folder the review should cover. The AI assistant cannot see anything outside it.</p>
      <FolderBrowser ctx={props.ctx} onChange={setChoice} />
      <div className="row between">
        <span className="muted small">Review scope: {describeChoice(props.ctx, choice)}</span>
        <div className="row">
          <button onClick={props.onClose}>Cancel</button>
          <button className="primary" disabled={!choice} onClick={() => choice && props.onPick(choice)}>
            {choice?.folder ? `Use “${choice.folder.name}”` : 'Use the entire drive'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
