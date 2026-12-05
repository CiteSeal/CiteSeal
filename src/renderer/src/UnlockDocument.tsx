// A document that was saved with a password to open: the document screen asks for the password.
import { useState, type FormEvent } from 'react';
import type { EvidenceRecord, Project } from '../../shared/types';
import { api } from './api';
import { Busy, errorText, Field } from './ui';

export function UnlockDocument({
  project,
  record,
  onOpened,
}: {
  project: Project;
  record: EvidenceRecord;
  /** The document was opened with its password and can be shown now. */
  onOpened(): void;
}) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const open = async (e: FormEvent) => {
    e.preventDefault();
    // What was typed stays in the field, so a wrong password can be put right without starting again.
    if (busy || !password) return;
    setBusy(true);
    setProblem(null);
    try {
      await api.unlockDocument(project.id, record.id, password);
      onOpened();
    } catch (err) {
      setProblem(errorText(err));
      setBusy(false);
    }
  };
  return (
    <div className="viewer-empty">
      <h2 className="display">This document is protected with a password</h2>
      <p className="muted">
        {record.name} was saved with a password to open, so nothing in it can be read until the password is given. A
        password that opens it is kept for {project.name} on this computer, encrypted, so every document of the project
        that opens with it is read from then on, here, by search and by the assistant. The password itself is never
        written to the audit log.
      </p>
      <form className="row unlock" onSubmit={(e) => void open(e)}>
        <Field label="Password">
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="off"
            spellCheck={false}
            autoFocus
            disabled={busy}
          />
        </Field>
        <button type="submit" className="primary" disabled={busy || !password}>
          <Busy on={busy} label="Opening…">
            Open
          </Busy>
        </button>
      </form>
      {problem && (
        <div className="error" role="alert">
          {problem}
        </div>
      )}
    </div>
  );
}
