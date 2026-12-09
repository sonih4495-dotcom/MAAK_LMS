/**
 * The one database connection pool, and the `Executor` type every repository method
 * accepts so it can run inside or outside a transaction:
 *
 *   async findById(id: string, exec: Executor = db) { return exec.selectFrom("users")... }
 */
import { Kysely, PostgresDialect, type PostgresPool, type PostgresPoolClient, type Transaction } from "kysely";
import pg from "pg";
import { config, isTest } from "../core/config";
import { getTenantId, isBypassRls } from "../core/tenant-context";
import { resolveConnectionConfig } from "./connection-config";
import type { DB } from "./types";

// timestamp without time zone is never used by the schema, but parse it as UTC anyway.
pg.types.setTypeParser(1114, (v: string) => new Date(`${v}Z`));
// int8 (bigint): money in minor units, file sizes and COUNT(*). Safe as numbers well below 2^53.
pg.types.setTypeParser(20, (v: string) => Number(v));
// numeric: averages and ratios.
pg.types.setTypeParser(1700, (v: string) => Number(v));

/**
 * citext[] and arrays of our enums have no built-in parser (text[] columns such as
 * courses.outcomes and questions.tags do), and their type OIDs
 * are assigned per database when the extension and the enums are created, so they are
 * looked up once at boot (initDbTypes) and parsed like text[]. Without this they arrive
 * as the literal string "{A,B}". Every entry point awaits initDbTypes() before
 * its first query: index.ts, worker.ts, cli.ts and the test harness.
 */
let textArrayOids: Set<number> | null = null;
/** text[] (OID 1009): citext[] values are text arrays on the wire. */
const textArray = pg.types.getTypeParser(1009 as Parameters<typeof pg.types.getTypeParser>[0]);
const types = {
  getTypeParser: ((oid: number, format?: "text" | "binary") => (textArrayOids?.has(oid) ? textArray : pg.types.getTypeParser(oid, format as "text"))) as typeof pg.types.getTypeParser,
};

const isVercel = process.env.VERCEL === "1" || Boolean(process.env.VERCEL_ENV || process.env.VERCEL_REGION);
const isTransactionPooler = /:6543(?:\/|\?|$)/.test(process.env.DATABASE_URL ?? "");

export const pool = new pg.Pool({
  ...resolveConnectionConfig(process.env),
  types,
  // Keep per-Lambda pool small and short-lived on serverless so Supabase session limits (e.g. 15) are shared cleanly.
  max: isVercel ? Math.min(config.DB_POOL_MAX, 3) : config.DB_POOL_MAX,
  idleTimeoutMillis: isVercel ? 1_500 : 30_000,
  allowExitOnIdle: isVercel,
  connectionTimeoutMillis: isVercel ? 15_000 : 10_000,
});

const clientContext = new WeakMap<pg.PoolClient, { tid: string; bypass: string }>();

function isTransientPoolError(err: unknown): boolean {
  const code = typeof (err as { code?: unknown })?.code === "string" ? (err as { code: string }).code : "";
  if (code === "53300" || code === "57P01" || code === "ETIMEDOUT" || code === "ECONNRESET") return true;
  const msg = err instanceof Error ? err.message : String(err);
  return /EMAXCONNSESSION|max clients reached|Connection terminated|timeout exceeded when trying to connect/i.test(msg);
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function acquireTenantClient(tid: string, bypass: string): Promise<pg.PoolClient> {
  for (let attempt = 0; ; attempt += 1) {
    let client: pg.PoolClient | undefined;
    try {
      client = await pool.connect();
      const cached = isTransactionPooler ? undefined : clientContext.get(client);
      if (!cached || cached.tid !== tid || cached.bypass !== bypass) {
        await client.query("SELECT set_config('role', 'lms_app', false), set_config('app.tenant_id', $1, false), set_config('app.bypass_rls', $2, false)", [tid, bypass]);
        if (!isTransactionPooler) clientContext.set(client, { tid, bypass });
      }
      return client;
    } catch (err) {
      if (client) {
        clientContext.delete(client);
        client.release(true);
      }
      if (attempt >= 3 || isTest || !isTransientPoolError(err)) throw err;
      await sleep(150 * (attempt + 1) + Math.floor(Math.random() * 100));
    }
  }
}

const tenantPool: PostgresPool = {
  async connect(): Promise<PostgresPoolClient> {
    const tid = getTenantId();
    const bypass = isBypassRls() ? "on" : "off";
    const client = await acquireTenantClient(tid, bypass);
    const origRelease = client.release.bind(client);
    let released = false;
    (client as unknown as { release: (err?: Error | boolean) => void }).release = (err?: Error | boolean) => {
      if (released) return;
      released = true;
      if (err) clientContext.delete(client);
      origRelease(err);
    };
    return client as unknown as PostgresPoolClient;
  },
  async end(): Promise<void> {
    await pool.end();
  },
};

export const db = new Kysely<DB>({ dialect: new PostgresDialect({ pool: tenantPool }) });

export type Executor = Kysely<DB> | Transaction<DB>;

export async function initDbTypes(): Promise<void> {
  if (textArrayOids !== null) return;
  for (let attempt = 0; ; attempt += 1) {
    try {
      const r = await pool.query<{ oid: number }>("SELECT to_regtype('citext[]')::oid AS oid UNION SELECT typarray AS oid FROM pg_type WHERE typtype = 'e' AND typarray <> 0");
      textArrayOids = new Set(r.rows.filter((x) => x.oid).map((x) => Number(x.oid)));
      return;
    } catch (err) {
      if (attempt >= 3 || isTest || !isTransientPoolError(err)) throw err;
      await sleep(150 * (attempt + 1) + Math.floor(Math.random() * 100));
    }
  }
}

export async function closeDb(): Promise<void> {
  await db.destroy();
}
