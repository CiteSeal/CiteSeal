import fs from 'node:fs';
import path from 'node:path';

/**
 * Keeps a second copy of the app off a data folder that one copy already has open. Two copies
 * writing the same projects file and audit log would overwrite each other's work.
 *
 * The lock is a file in the folder holding the owner's process id. A lock left behind by a copy
 * that crashed names a process that no longer runs, so it is taken over.
 */
export function lockDataFolder(dataDir: string): { release: () => void } | { heldBy: number } {
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, 'app.lock');
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(file, String(process.pid), { flag: 'wx' });
      return {
        release: () => {
          try { if (fs.readFileSync(file, 'utf8') === String(process.pid)) fs.rmSync(file); } catch { /* already gone */ }
        },
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
    const owner = Number(fs.readFileSync(file, 'utf8'));
    if (owner && owner !== process.pid && isRunning(owner)) return { heldBy: owner };
    console.warn(`[folderLock] taking over a lock left by process ${owner || 'unknown'}, which is not running`);
    fs.rmSync(file, { force: true });
  }
  throw new Error(`Could not lock the data folder ${dataDir}.`);
}

function isRunning(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (err) { return (err as NodeJS.ErrnoException).code === 'EPERM'; }
}
