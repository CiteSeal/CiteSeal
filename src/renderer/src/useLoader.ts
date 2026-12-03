import { useCallback, useEffect, useState } from 'react';
import { errorText } from '../../shared/text';
import { onProjectChanged } from './api';

/** Something read from one project's log, read again when that log has moved. */
export function useLoader<T>(
  projectId: string,
  load: () => Promise<T>,
  notify: (message: string) => void,
): [T | null, () => Promise<void>] {
  const [value, setValue] = useState<T | null>(null);
  // Settles once the value is in, or the failure has been told.
  const reload = useCallback(
    () =>
      load()
        .then(setValue)
        .catch((err: unknown) => notify(errorText(err))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [notify],
  );
  useEffect(() => void reload(), [reload]);
  // A teammate changed something and this computer has fetched it: show it without a click.
  useEffect(() => onProjectChanged(projectId, ['project'], () => void reload()), [projectId, reload]);
  return [value, reload];
}

// ---------- Findings ----------
