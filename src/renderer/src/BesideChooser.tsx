import { useEffect, useRef, useState } from 'react';
import type { FileNote } from '../../shared/types';
import { FileCombo } from './FileFilter';
import { Field, Modal } from './ui';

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
  /** Opens the file chosen beside this one. Resolves once it is open, or could not be. */
  onFile(file: FileNote): Promise<void>;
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
  return (
    <Modal
      title="Side by side"
      className="beside-modal"
      onClose={props.onClose}
      footer={
        <>
          <button onClick={props.onClose}>Cancel</button>
          <button
            className="primary"
            disabled={!file || busy}
            onClick={async () => {
              if (!file) return;
              setBusy(true);
              await props.onFile(file);
              setBusy(false);
            }}
          >
            {busy ? 'Opening…' : 'Show side by side'}
          </button>
        </>
      }
    >
      <p className="muted">
        Show another document beside “{props.name}”, or this one twice, to read two places in it at once. Each side
        scrolls on its own; <b>Link scrolling</b> at the top keeps them together.
      </p>
      <button className="beside-same" onClick={props.onSame}>
        This document again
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
          onChange={setPicked}
          placeholder={files === null ? "Listing the project's files…" : 'Name, title or folder'}
          disabled={files === null}
          listLabel="Documents to show beside this one"
          noMatch="No file in this project has that in its name, title or folder."
          none="The project has no other file."
        />
      </Field>
    </Modal>
  );
}
