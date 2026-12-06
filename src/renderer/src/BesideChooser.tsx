import { useEffect, useRef, useState } from 'react';
import type { FileNote } from '../../shared/types';
import { FileCombo } from './FileFilter';
import { Field, Icon, Modal } from './ui';

/**
 * What to show beside the document open: the same document again, to look at two places in it at once, or another of
 * the project's files, found by part of its name, title or folder.
 */
export function BesideChooser(props: {
  /** What the open document is called. */
  name: string;
  /** The file the open document is, left out of the list. */
  fileKey?: string;
  files(): Promise<FileNote[]>;
  onClose(): void;
  onSame(): void;
  /** Opens the file chosen beside this one. Resolves once it is open, or with why it could not be opened. */
  onFile(file: FileNote): Promise<string | void>;
}) {
  const [files, setFiles] = useState<FileNote[] | null>(null);
  const [picked, setPicked] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useRef(props.files);
  useEffect(() => {
    let gone = false;
    void load.current().then(
      (list) => !gone && setFiles(list),
      () => !gone && setFiles([]),
    );
    return () => {
      gone = true;
    };
  }, []);
  const offered = (files ?? []).filter((f) => f.key !== props.fileKey);
  const file = offered.find((f) => f.key === picked);
  /** Why the file chosen could not be opened, said under the box until another is chosen. */
  const [failed, setFailed] = useState<string | null>(null);
  const open = async () => {
    if (!file || busy) return;
    setBusy(true);
    setFailed(null);
    const why = await props.onFile(file);
    setBusy(false);
    if (why) setFailed(why);
  };
  return (
    <Modal
      title="Side by side"
      className="beside-modal"
      onClose={props.onClose}
      footer={
        <>
          <button onClick={props.onClose}>Cancel</button>
          <button className="primary" type="submit" form="beside-form" disabled={!file || busy}>
            {busy ? 'Opening…' : 'Show side by side'}
          </button>
        </>
      }
    >
      <form
        id="beside-form"
        className="beside-form"
        // Enter in the box, once a file is chosen, shows it.
        onSubmit={(e) => {
          e.preventDefault();
          void open();
        }}
      >
        {/* What will be shown: this document on the left, and on the right the one chosen, filled in as it is. */}
        <div className="beside-sketch" aria-hidden="true">
          <span className="beside-pane">{props.name}</span>
          <span key={file?.key ?? ''} className={`beside-pane${file ? ' chosen' : ' unchosen'}`}>
            {file?.name ?? '?'}
          </span>
        </div>
        <button type="button" className="beside-same" onClick={props.onSame}>
          <Icon name="columns" size={14} /> This document, twice
        </button>
        <Field label="Another document">
          <FileCombo
            id="beside-file"
            label="Another document"
            files={offered.map((f) => ({
              id: f.key,
              name: f.name,
              words: `${f.title ?? ''} ${f.path}`,
              detail: f.title ? `${f.title} · ${f.path}` : f.path,
            }))}
            value={picked}
            onChange={(key) => {
              setPicked(key);
              setFailed(null);
            }}
            placeholder={files === null ? "Listing the project's files…" : 'Find a file by name, title or folder'}
            disabled={files === null}
            listLabel="Documents to show beside this one"
            noMatch="No file in this project has that in its name, title or folder."
            none="The project has no other file."
          />
        </Field>
        {failed && (
          <p className="beside-failed" role="alert">
            {failed}
          </p>
        )}
      </form>
    </Modal>
  );
}
