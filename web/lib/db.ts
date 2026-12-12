/**
 * Read-only SQL access for the web app. Alembic (Python) owns the schema; this file only reads.
 *
 * - DATABASE_URL=sqlite:///<path> (local dev): the SQLite file the collectors write, read with
 *   sql.js (pure WebAssembly, no native build). The file is reloaded when it changes on disk.
 * - DATABASE_URL=postgres://... (production): Neon via its HTTP driver (one fetch per query).
 *
 * Queries use `?` placeholders; they're rewritten to $1, $2... for Postgres.
 */
import fs from "node:fs";
import path from "node:path";
import type { Database, SqlJsStatic } from "sql.js";

export type Row = Record<string, unknown>;

function databaseUrl(): string {
  return process.env.DATABASE_URL || "sqlite:///../receipts.db";
}

export function isPostgres(): boolean {
  return databaseUrl().startsWith("postgres");
}

// --- SQLite (sql.js) -------------------------------------------------------------------------

let sqlJs: SqlJsStatic | null = null;
// One in-flight or loaded database per file version, shared by concurrent queries.
let cached: { file: string; mtimeMs: number; db: Promise<Database> } | null = null;

export function sqlitePath(url = databaseUrl()): string {
  const raw = url.replace(/^sqlite:\/\//, "");
  // sqlite:////abs/path -> /abs/path ; sqlite:///rel/path -> rel/path (relative to web/)
  const p = raw.startsWith("//") ? raw.slice(1) : raw.replace(/^\//, "");
  // Local dev only: the database file sits outside the app, so keep it out of build tracing.
  return path.isAbsolute(p) ? p : path.resolve(/*turbopackIgnore: true*/ process.cwd(), p);
}

async function sqlJsStatic(): Promise<SqlJsStatic> {
  if (!sqlJs) {
    const init = (await import("sql.js")).default;
    const wasmDir = path.join(/*turbopackIgnore: true*/ process.cwd(), "node_modules", "sql.js", "dist");
    sqlJs = await init({ locateFile: (f: string) => path.join(wasmDir, f) });
  }
  return sqlJs;
}

function sqlite(): Promise<Database> {
  const file = sqlitePath();
  const { mtimeMs } = fs.statSync(file);
  if (cached && cached.file === file && cached.mtimeMs === mtimeMs) return cached.db;
  // The previous version is left for the garbage collector rather than closed, because a query
  // that started before the file changed may still be using it.
  const db = sqlJsStatic().then((SQL) => new SQL.Database(fs.readFileSync(file)));
  cached = { file, mtimeMs, db };
  return db;
}

// --- Postgres ----------------------------------------------------------------------------------

// Neon's HTTP driver: each query is one fetch, so there is no socket to open or close. Raw TCP
// drivers (postgres.js) failed on Workers with "releaseLock() ... outstanding read promises".
async function pgQuery(sql: string, params: unknown[]): Promise<Row[]> {
  const { neon } = await import("@neondatabase/serverless");
  return (await neon(databaseUrl()).query(toPg(sql), params)) as Row[];
}

export function toPg(sql: string): string {
  let n = 0;
  return sql.replace(/\?/g, () => "$" + String(++n));
}

// --- public API --------------------------------------------------------------------------------

export async function query<T extends Row = Row>(sql: string, params: unknown[] = []): Promise<T[]> {
  if (isPostgres()) {
    return (await pgQuery(sql, params)) as T[];
  }
  const db = await sqlite();
  const stmt = db.prepare(sql);
  try {
    stmt.bind(params as (string | number | null)[]);
    const rows: T[] = [];
    while (stmt.step()) rows.push(stmt.getAsObject() as T);
    return rows;
  } finally {
    stmt.free();
  }
}

/** Dates and booleans as each backend stores them: Postgres takes ISO and true/false; SQLite
 * (as Python writes it) naive UTC text and 1/0. */
export function param(v: unknown): unknown {
  if (typeof v === "boolean") return isPostgres() ? v : Number(v);
  if (!(v instanceof Date)) return v;
  return isPostgres() ? v.toISOString() : v.toISOString().replace("T", " ").replace("Z", "");
}

/**
 * The site's few writes: corrections, saved watchlists, notes and the Ask log. Postgres in
 * production. Locally the SQLite file is written back in place (fine for one developer).
 */
export async function execute(sql: string, params: unknown[] = []): Promise<void> {
  const values = params.map(param);
  if (isPostgres()) {
    await pgQuery(sql, values);
    return;
  }
  const file = sqlitePath();
  const SQL = await sqlJsStatic();
  const db = new SQL.Database(fs.readFileSync(file));
  try {
    db.run(sql, values as (string | number | null)[]);
    const tmp = `${file}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, Buffer.from(db.export()));
    fs.renameSync(tmp, file);
  } finally {
    db.close();
  }
}

export async function insertCorrection(projectId: number | null, contact: string, message: string): Promise<void> {
  await execute(
    "INSERT INTO corrections (project_id, requester_contact, message, status, created_at) VALUES (?, ?, ?, 'open', ?)",
    [projectId, contact, message, new Date()],
  );
}

/** JSON columns: SQLite returns text, Postgres returns parsed values. */
export function json<T>(value: unknown, fallback: T): T {
  if (value === null || value === undefined) return fallback;
  if (typeof value === "string") {
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }
  return value as T;
}

/** Booleans: SQLite returns 0/1, Postgres returns true/false. null stays null (Unknown). */
export function bool(value: unknown): boolean | null {
  if (value === null || value === undefined) return null;
  return value === true || value === 1 || value === "1" || value === "t";
}

/** Timestamps are UTC. SQLite stores them without a timezone, so naive strings are read as UTC. */
export function ts(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (value instanceof Date) return value.toISOString();
  const s = String(value).replace(" ", "T");
  const iso = /[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function num(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
