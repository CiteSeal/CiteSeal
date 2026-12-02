import fs from 'node:fs';
import path from 'node:path';

export interface Sql {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<{ rows: T[] }>;
}

export interface Db extends Sql {
  /** Run fn in one transaction; rolled back if it throws. */
  tx<T>(fn: (sql: Sql) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/**
 * How to reach the database. A managed database (DigitalOcean and others) signs its certificate with its own
 * authority and hands that authority's certificate over separately. When one is given, the connection is
 * encrypted and checked against it. The `sslmode` in the address is dropped in that case, because the
 * driver would otherwise let it override the certificate given here.
 */
export function poolOptions(
  connectionString: string,
  caCert: string | null,
): { connectionString: string; ssl?: { ca: string; rejectUnauthorized: true } } {
  if (!caCert) return { connectionString };
  const url = new URL(connectionString);
  for (const key of ['sslmode', 'sslrootcert', 'sslcert', 'sslkey']) url.searchParams.delete(key);
  return { connectionString: url.toString(), ssl: { ca: caCert, rejectUnauthorized: true } };
}

export async function pgDb(connectionString: string, caCert: string | null = null): Promise<Db> {
  const { default: pg } = await import('pg');
  const pool = new pg.Pool(poolOptions(connectionString, caCert));
  return {
    query: (text, params) => pool.query(text, params) as never,
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn({ query: (text, params) => client.query(text, params) as never });
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

const MIGRATIONS_DIR = path.join(import.meta.dirname, 'migrations');

/** Apply every migration file in `dir` not yet recorded, in name order, each in its own transaction. This server's own by default. */
export async function migrate(db: Db, dir = MIGRATIONS_DIR): Promise<string[]> {
  await db.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at text NOT NULL)');
  const done = new Set(
    (await db.query<{ name: string }>('SELECT name FROM schema_migrations')).rows.map((r) => r.name),
  );
  const applied: string[] = [];
  for (const name of fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort()) {
    if (done.has(name)) continue;
    const sqlText = fs.readFileSync(path.join(dir, name), 'utf8');
    await db.tx(async (sql) => {
      await sql.query(sqlText);
      await sql.query('INSERT INTO schema_migrations (name, applied_at) VALUES ($1, $2)', [
        name,
        new Date().toISOString(),
      ]);
    });
    applied.push(name);
  }
  return applied;
}
