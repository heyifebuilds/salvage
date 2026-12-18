// The only way into the database. Picks node:sqlite when the running Node has it,
// else sql.js (WASM). No native modules: the .mcpb must run on Claude Desktop's Node.

import { existsSync, readFileSync, writeFileSync, renameSync, chmodSync, rmSync } from 'node:fs';
import { log } from '../log.js';

/** @typedef {'node:sqlite' | 'sql.js'} EngineName */

/**
 * @typedef {object} Db
 * @property {EngineName} engine
 * @property {(sql: string) => void} exec
 * @property {(sql: string, params?: unknown[]) => Record<string, unknown>[]} all
 * @property {(sql: string, params?: unknown[]) => void} run
 * @property {<T>(fn: () => T) => T} tx runs fn in one transaction
 * @property {() => void} close
 */

/**
 * Which engine this process can use. SALVAGE_FORCE_ENGINE=sql.js exists for tests.
 * @returns {Promise<EngineName>}
 */
export async function probeEngine() {
  if (process.env.SALVAGE_FORCE_ENGINE === 'sql.js') return 'sql.js';
  try {
    await import('node:sqlite');
    return 'node:sqlite';
  } catch {
    return 'sql.js';
  }
}

/**
 * Open a database. path ':memory:' for an in-memory one.
 * With sql.js the database lives in memory and is written to the file after every change
 * outside a transaction and after every committed transaction: whole file, atomic rename, mode 0600.
 * @param {string} [path]
 * @returns {Promise<Db>}
 */
export async function openDb(path = ':memory:') {
  const engine = await probeEngine();
  const started = Date.now();
  /** @type {Db} */
  let db;
  if (engine === 'node:sqlite') {
    const { DatabaseSync } = await import('node:sqlite');
    const raw = new DatabaseSync(path);
    db = {
      engine,
      exec: (sql) => raw.exec(sql),
      all: (sql, params = []) => /** @type {Record<string, unknown>[]} */ (raw.prepare(sql).all(.../** @type {any[]} */ (params))),
      run: (sql, params = []) => { raw.prepare(sql).run(.../** @type {any[]} */ (params)); },
      tx: (fn) => tx(raw, fn),
      close: () => raw.close(),
    };
  } else {
    // @ts-expect-error sql.js ships no type declarations
    const { default: initSqlJs } = await import('sql.js');
    const SQL = await initSqlJs();
    const file = path === ':memory:' ? null : path;
    const raw = new SQL.Database(file && existsSync(file) ? readFileSync(file) : undefined);
    let depth = 0;
    const save = () => {
      if (!file || depth > 0) return;
      const tmp = `${file}.tmp-${process.pid}`;
      // A stale temp file (or a link planted in its place) is removed, never written through:
      // 'wx' refuses any path that exists, a dangling link included (Security pass, 14 Dec).
      rmSync(tmp, { force: true });
      writeFileSync(tmp, raw.export(), { mode: 0o600, flag: 'wx' });
      chmodSync(tmp, 0o600);
      renameSync(tmp, file);
    };
    db = {
      engine,
      exec: (sql) => { raw.exec(sql); save(); },
      all: (sql, params = []) => {
        const stmt = raw.prepare(sql);
        stmt.bind(/** @type {any} */ (params));
        const rows = [];
        while (stmt.step()) rows.push(stmt.getAsObject());
        stmt.free();
        return rows;
      },
      run: (sql, params = []) => { raw.run(sql, /** @type {any} */ (params)); save(); },
      tx: (fn) => {
        depth++;
        try {
          return tx(raw, fn);
        } finally {
          depth--;
          save();
        }
      },
      close: () => { save(); raw.close(); },
    };
  }
  log('db.open', { engine, ms: Date.now() - started });
  return db;
}

/**
 * Open a database file to read only: another data folder's, for the clients overview. Nothing is
 * ever written to it. node:sqlite opens it read-only; sql.js reads the bytes and never saves.
 * @param {string} path
 * @returns {Promise<Db>}
 */
export async function openDbReadOnly(path) {
  const engine = await probeEngine();
  const refuse = () => { throw Object.assign(new Error('read only'), { code: 'read_only' }); };
  if (engine === 'node:sqlite') {
    const { DatabaseSync } = await import('node:sqlite');
    const raw = new DatabaseSync(path, { readOnly: true });
    return {
      engine,
      exec: refuse,
      all: (sql, params = []) => /** @type {Record<string, unknown>[]} */ (raw.prepare(sql).all(.../** @type {any[]} */ (params))),
      run: refuse,
      tx: (fn) => fn(),
      close: () => raw.close(),
    };
  }
  // @ts-expect-error sql.js ships no type declarations
  const { default: initSqlJs } = await import('sql.js');
  const SQL = await initSqlJs();
  const raw = new SQL.Database(readFileSync(path));
  return {
    engine,
    exec: refuse,
    all: (sql, params = []) => {
      // sql.js would run a write in memory: refuse anything but a read, as node:sqlite does.
      if (!/^\s*(SELECT|WITH)\b/i.test(sql)) refuse();
      const stmt = raw.prepare(sql);
      stmt.bind(/** @type {any} */ (params));
      const rows = [];
      while (stmt.step()) rows.push(stmt.getAsObject());
      stmt.free();
      return rows;
    },
    run: refuse,
    tx: (fn) => fn(),
    close: () => raw.close(),
  };
}

/**
 * @template T
 * @param {{ exec: (sql: string) => unknown }} raw
 * @param {() => T} fn
 * @returns {T}
 */
function tx(raw, fn) {
  raw.exec('BEGIN');
  try {
    const out = fn();
    raw.exec('COMMIT');
    return out;
  } catch (e) {
    try {
      raw.exec('ROLLBACK');
    } catch {
      // SQLite may have ended the transaction itself (disk full, I/O error): keep the real error.
    }
    throw e;
  }
}
