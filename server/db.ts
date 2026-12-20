/**
 * Data layer.
 *
 * AtomicFlow keeps its data in a real relational database (SQLite, via sql.js / WebAssembly)
 * with foreign keys, CHECK constraints and indexes. The database file is persisted through a
 * small Storage interface:
 *
 *   - MemoryStorage: tests
 *   - FileStorage:   local development (data/atomicflow.sqlite)
 *   - BlobStorage:   production on Vercel (a private Vercel Blob object)
 *
 * Every write runs inside a SQL transaction and is then saved with an ETag check
 * (optimistic concurrency). If another server instance saved first, the write is
 * discarded, the latest database is reloaded and the change is replayed. So two
 * people dragging cards at the same moment never overwrite each other.
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import initSqlJs, { type Database, type SqlJsStatic } from "sql.js";

export class PreconditionFailed extends Error {}

export interface Snapshot {
  bytes: Uint8Array | null; // null = no database saved yet
  etag: string | null;
}

export interface Storage {
  /** Load the database. When `knownEtag` still matches, return { unchanged: true }. */
  load(knownEtag: string | null): Promise<Snapshot | { unchanged: true }>;
  /** Save; must throw PreconditionFailed if the stored etag is no longer `expectedEtag`. */
  save(bytes: Uint8Array, expectedEtag: string | null): Promise<string>;
}

export class MemoryStorage implements Storage {
  private bytes: Uint8Array | null = null;
  private version = 0;
  async load(knownEtag: string | null) {
    const etag = this.bytes ? `m${this.version}` : null;
    if (etag && etag === knownEtag) return { unchanged: true as const };
    return { bytes: this.bytes ? new Uint8Array(this.bytes) : null, etag };
  }
  async save(bytes: Uint8Array, expectedEtag: string | null) {
    const current = this.bytes ? `m${this.version}` : null;
    if (current !== expectedEtag) throw new PreconditionFailed("stale write");
    this.bytes = new Uint8Array(bytes);
    this.version += 1;
    return `m${this.version}`;
  }
}

export class FileStorage implements Storage {
  constructor(private file: string) {}
  private etagOf(stat: fs.Stats) {
    return `f${stat.mtimeMs}-${stat.size}`;
  }
  async load(knownEtag: string | null) {
    if (!fs.existsSync(this.file)) return { bytes: null, etag: null };
    const etag = this.etagOf(fs.statSync(this.file));
    if (etag === knownEtag) return { unchanged: true as const };
    return { bytes: new Uint8Array(fs.readFileSync(this.file)), etag };
  }
  async save(bytes: Uint8Array, expectedEtag: string | null) {
    const current = fs.existsSync(this.file) ? this.etagOf(fs.statSync(this.file)) : null;
    if (current !== expectedEtag) throw new PreconditionFailed("stale write");
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, bytes);
    fs.renameSync(tmp, this.file);
    return this.etagOf(fs.statSync(this.file));
  }
}

export class BlobStorage implements Storage {
  constructor(private pathname = "atomicflow/atomicflow.sqlite") {}
  async load(knownEtag: string | null) {
    const { get } = await import("@vercel/blob");
    const res = await get(this.pathname, {
      access: "private",
      useCache: false,
      ...(knownEtag ? { ifNoneMatch: knownEtag } : {}),
    });
    if (!res) return { bytes: null, etag: null };
    if (res.statusCode === 304) return { unchanged: true as const };
    const buf = new Uint8Array(await new Response(res.stream).arrayBuffer());
    return { bytes: buf, etag: res.blob.etag };
  }
  async save(bytes: Uint8Array, expectedEtag: string | null) {
    const { put, BlobPreconditionFailedError } = await import("@vercel/blob");
    try {
      const res = await put(this.pathname, Buffer.from(bytes), {
        access: "private",
        addRandomSuffix: false,
        allowOverwrite: true,
        contentType: "application/vnd.sqlite3",
        ...(expectedEtag ? { ifMatch: expectedEtag } : {}),
      });
      return res.etag;
    } catch (err) {
      if (err instanceof BlobPreconditionFailedError) throw new PreconditionFailed("stale write");
      throw err;
    }
  }
}

export const SCHEMA_VERSION = 1;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  color         TEXT NOT NULL,
  is_demo       INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS boards (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  color      TEXT NOT NULL,
  is_demo    INTEGER NOT NULL DEFAULT 0,
  version    INTEGER NOT NULL DEFAULT 1,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS board_members (
  board_id  TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  user_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role      TEXT NOT NULL CHECK (role IN ('owner','member','viewer')),
  added_at  TEXT NOT NULL,
  PRIMARY KEY (board_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_members_user ON board_members(user_id);

CREATE TABLE IF NOT EXISTS lists (
  id         TEXT PRIMARY KEY,
  board_id   TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  title      TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 60),
  is_done    INTEGER NOT NULL DEFAULT 0,
  position   REAL NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lists_board ON lists(board_id, position);

CREATE TABLE IF NOT EXISTS cards (
  id          TEXT PRIMARY KEY,
  board_id    TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  list_id     TEXT NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
  title       TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 140),
  description TEXT NOT NULL DEFAULT '',
  priority    TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low','medium','high')),
  due_date    TEXT,
  assignee_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  labels      TEXT NOT NULL DEFAULT '[]',
  position    REAL NOT NULL,
  created_by  TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cards_list ON cards(list_id, position);
CREATE INDEX IF NOT EXISTS idx_cards_board ON cards(board_id);

CREATE TABLE IF NOT EXISTS activity (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  board_id   TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  user_id    TEXT REFERENCES users(id) ON DELETE SET NULL,
  message    TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_activity_board ON activity(board_id, id DESC);
`;

let sqlPromise: Promise<SqlJsStatic> | null = null;
function sqlJs() {
  if (!sqlPromise) {
    const require = createRequire(import.meta.url);
    const wasmPath = require.resolve("sql.js/dist/sql-wasm.wasm");
    const wasmBinary = fs.readFileSync(wasmPath);
    sqlPromise = initSqlJs({ wasmBinary: wasmBinary.buffer.slice(wasmBinary.byteOffset, wasmBinary.byteOffset + wasmBinary.byteLength) as ArrayBuffer });
  }
  return sqlPromise;
}

/** Tiny helpers so route code reads like SQL, not like sql.js plumbing. */
export class Sql {
  constructor(public raw: Database) {}
  all<T = Record<string, unknown>>(sql: string, params: unknown[] = []): T[] {
    const stmt = this.raw.prepare(sql);
    try {
      stmt.bind(params as never);
      const rows: T[] = [];
      while (stmt.step()) rows.push(stmt.getAsObject() as T);
      return rows;
    } finally {
      stmt.free();
    }
  }
  get<T = Record<string, unknown>>(sql: string, params: unknown[] = []): T | undefined {
    return this.all<T>(sql, params)[0];
  }
  run(sql: string, params: unknown[] = []): number {
    this.raw.run(sql, params as never);
    return this.raw.getRowsModified();
  }
}

class Mutex {
  private tail: Promise<unknown> = Promise.resolve();
  run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.tail.then(fn, fn);
    this.tail = next.catch(() => undefined);
    return next;
  }
}

export type Seeder = (db: Sql) => void;

export class Store {
  private db: Database | null = null;
  private etag: string | null = null;
  private lastSync = 0;
  private lock = new Mutex();

  constructor(
    private storage: Storage,
    private seed: Seeder,
    private opts: { readStalenessMs?: number } = {},
  ) {}

  private async sync(force: boolean): Promise<void> {
    const fresh = Date.now() - this.lastSync < (this.opts.readStalenessMs ?? 1500);
    if (this.db && !force && fresh) return;
    const SQL = await sqlJs();
    const res = await this.storage.load(this.db ? this.etag : null);
    this.lastSync = Date.now();
    if ("unchanged" in res) return;
    this.db?.close();
    this.db = res.bytes ? new SQL.Database(res.bytes) : new SQL.Database();
    this.etag = res.etag;
    this.db.run("PRAGMA foreign_keys = ON;");
    if (!res.bytes) {
      // Brand-new database: create schema + demo data and persist it.
      this.db.run(SCHEMA);
      const sql = new Sql(this.db);
      sql.run("INSERT INTO meta(key, value) VALUES ('schema_version', ?)", [String(SCHEMA_VERSION)]);
      this.seed(sql);
      try {
        this.etag = await this.storage.save(this.db.export(), null);
        this.db.run("PRAGMA foreign_keys = ON;");
      } catch (err) {
        if (!(err instanceof PreconditionFailed)) throw err;
        this.db.close();
        this.db = null; // someone else created it first, load theirs
        return this.sync(true);
      }
    } else {
      this.db.run(SCHEMA); // idempotent: CREATE ... IF NOT EXISTS
    }
  }

  /**
   * Read-only access. By default data may be up to ~1.5s old across server instances (fine for polling);
   * pass { fresh: true } to check storage first, so a user always reads back their own writes.
   */
  read<T>(fn: (db: Sql) => T, opts: { fresh?: boolean } = {}): Promise<T> {
    return this.lock.run(async () => {
      await this.sync(!!opts.fresh);
      return fn(new Sql(this.db!));
    });
  }

  /** Transactional write, persisted with an ETag check and replayed on conflict. */
  write<T>(fn: (db: Sql) => T): Promise<T> {
    return this.lock.run(async () => {
      for (let attempt = 0; attempt < 5; attempt++) {
        await this.sync(true);
        const db = this.db!;
        db.run("BEGIN");
        let result: T;
        try {
          result = fn(new Sql(db));
          db.run("COMMIT");
        } catch (err) {
          db.run("ROLLBACK");
          throw err;
        }
        try {
          this.etag = await this.storage.save(db.export(), this.etag);
          db.run("PRAGMA foreign_keys = ON;");
          this.lastSync = Date.now();
          return result;
        } catch (err) {
          if (!(err instanceof PreconditionFailed)) throw err;
          // Another instance won the race. Drop our copy, reload, replay.
          db.close();
          this.db = null;
          this.etag = null;
        }
      }
      throw new Error("Could not save after several retries. Please try again.");
    });
  }
}

export function storageFromEnv(): Storage {
  if (process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID) return new BlobStorage();
  if (process.env.NODE_ENV === "test") return new MemoryStorage();
  return new FileStorage(path.resolve(process.env.DATA_FILE || "data/atomicflow.sqlite"));
}
