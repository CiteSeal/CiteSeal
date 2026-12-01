// The app's local database, read whole for scripts that prepare a copy of it (screenshots, the demo video).
// They write their edited copy back as db.json and remove citeseal.db, so the app imports it on start,
// the same way it takes over a db.json from an earlier version.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/** The database in a data folder as one object, from citeseal.db, or from db.json in an older folder. */
export function readAppDb(dir) {
  const file = path.join(dir, 'citeseal.db');
  if (!fs.existsSync(file)) return JSON.parse(fs.readFileSync(path.join(dir, 'db.json'), 'utf8'));
  const sql = new DatabaseSync(file, { readOnly: true });
  const db = {};
  for (const r of sql.prepare('SELECT key, json FROM value').all()) db[r.key] = JSON.parse(r.json);
  for (const r of sql.prepare('SELECT kind, json FROM item ORDER BY kind, pos').all()) (db[r.kind] ??= []).push(JSON.parse(r.json));
  sql.close();
  return db;
}

/** Leave `db` in the folder as db.json for the app to import, with no database file to take precedence. */
export function writeAppDbForImport(dir, db) {
  for (const f of ['citeseal.db', 'citeseal.db-wal', 'citeseal.db-shm']) fs.rmSync(path.join(dir, f), { force: true });
  fs.writeFileSync(path.join(dir, 'db.json'), JSON.stringify(db));
}
