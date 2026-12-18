// The running app: the founder's database, the demo database, which one is on screen, and the
// sync. Shared by the MCP tools and the dashboard so both see the same thing.

import { mkdirSync, chmodSync, existsSync, rmSync, readdirSync, lstatSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { openDb } from '../db/engine.js';
import { migrate } from '../db/store.js';
import { createClient } from '../pipedrive/client.js';
import { syncPipedrive } from '../pipedrive/sync.js';
import { loadDemo, scanAndSave, currentSettings, alignCurrency } from './scanner.js';
import { latestScanId } from '../view/report.js';
import { log } from '../log.js';
import { createWriteClient } from '../queue/writeclient.js';
import { crmName } from '../crm/names.js';
import { loadConnector } from '../crm/connectors.js';
import { syncCrm } from '../crm/sync.js';

/** What the founder sees when a sync stops (Spec: First-run failures). Fixed words. */
export const SYNC_COPY = {
  bad_token: "That token didn't work. Copy it again from the API page.",
  forbidden: 'Your admin needs to switch on API for you: Settings, Manage users, Permission sets, tick use API.',
  budget_429: "Paused: today's Pipedrive API allowance is used up. We'll finish after midnight. Nothing is lost.",
  own_cap: 'Paused to leave room for your other tools. Resumes tomorrow, or raise the cap in Settings.',
  cloudflare_403: 'Pipedrive asked us to slow down. Trying again in 24 hours.',
  budget_floor: "Paused: today's Pipedrive API allowance is nearly used up. We'll finish after midnight. Nothing is lost.",
  no_token: 'Add your CRM key (Pipedrive, HubSpot, Attio or Close) in Claude Desktop: Settings, Desktop app, Extensions, Salvage, or in your MCP client\'s settings for Salvage. Then ask Claude to run your scan.',
  api_error: 'Pipedrive gave an error. Nothing is lost. Try again in a few minutes.',
  shape_mismatch: "Pipedrive sent something we didn't expect, so we stopped to be safe. Nothing is lost.",
};

/**
 * The same messages for HubSpot, Attio and Close, which have no daily token budget.
 * @param {string} name e.g. 'HubSpot'
 * @returns {Record<string, string>}
 */
export function syncCopyFor(name) {
  return {
    bad_token: `That key didn't work. Make a new one in ${name} and add it again.`,
    forbidden: `${name} said no to this key. Check it has the read scopes the guide lists.`,
    rate_limited: `${name} asked us to slow down. Nothing is lost. Try again in a few minutes.`,
    no_token: `Add your ${name} key in Claude Desktop: Settings, Desktop app, Extensions, Salvage. Then ask Claude to run your scan.`,
    api_error: `${name} gave an error. Nothing is lost. Try again in a few minutes.`,
    network: `Couldn't reach ${name}. Check your connection, then try again.`,
    shape_mismatch: `${name} sent something we didn't expect, so we stopped to be safe. Nothing is lost.`,
    write_scope: `This ${name} key can change records. Salvage only reads: make a key with read scopes only and add it again.`,
    too_many_pages: `${name} has more records than Salvage reads in one go. Nothing is lost. Tell heyife so we can raise the limit.`,
  };
}

/** Folders that sync to the cloud (Spec: Security, data folder). */
const CLOUD_HINTS = [/icloud|mobile documents|clouddocs/i, /onedrive/i, /dropbox/i, /google ?drive|googledrive|my drive/i];
export const CLOUD_WARNING = 'This folder syncs to the cloud. Your CRM data would leave this computer.';

/**
 * @param {{ dataDir?: string | null, pipedriveToken?: string | null, crm?: { kind: string, token: string | null }, fetch?: typeof fetch, sleep?: (ms: number) => Promise<void>, now?: () => string, appVersion?: string, writes?: boolean, writeGapMs?: number, writeTimeoutMs?: number, clientsDir?: string | null }} o
 *   crm: which CRM to read and its key (HubSpot, Attio, Close). Without it, Pipedrive with pipedriveToken.
 *   writes: v2 write-back (SALVAGE_V2_WRITES=1). Off in M1: M1 never writes.
 *   dataDir null: keep everything in memory (tests).
 */
export async function createApp(o = {}) {
  const now = o.now ?? (() => new Date().toISOString());
  const crmKindOpt = o.crm?.kind ?? 'pipedrive';
  const token = crmKindOpt === 'pipedrive' ? o.crm?.token ?? o.pipedriveToken ?? null : o.crm?.token ?? null;
  /** @type {Record<string, string>} */
  const copy = crmKindOpt === 'pipedrive' ? SYNC_COPY : syncCopyFor(crmName(crmKindOpt));
  const dataDir = o.dataDir === null ? null : resolve(o.dataDir || join(homedir(), 'Salvage'));
  if (dataDir) {
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    if (process.platform !== 'win32') chmodSync(dataDir, 0o700);
  }
  const dbPath = dataDir ? join(dataDir, 'salvage.sqlite') : ':memory:';
  // Never open the database through a symbolic link: someone could point it at a file Salvage
  // didn't make, and Salvage would write CRM data into it (Security pass, 14 Dec).
  if (dataDir && lstatSync(dbPath, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw Object.assign(new Error('salvage.sqlite in the data folder is a link to somewhere else. Remove it, or pick another folder.'), { code: 'db_is_link' });
  }
  let real = await openDb(dbPath);
  migrate(real);
  if (dataDir && process.platform !== 'win32' && existsSync(join(dataDir, 'salvage.sqlite'))) chmodSync(join(dataDir, 'salvage.sqlite'), 0o600);
  /** @type {import('../db/engine.js').Db | null} */
  let demo = null;
  /** @type {'demo' | 'real'} */
  let view = latestScanId(real) != null ? 'real' : 'demo';
  /** @type {{ running: boolean, status: string | null, error: string | null, message: string | null, records: number, tokens: number }} */
  const sync = { running: false, status: null, error: null, message: null, records: 0, tokens: 0 };
  /** @type {Promise<unknown> | null} */
  let syncing = null;

  /** The last x-daily-requests-left Pipedrive sent, with its UTC day: the write floor needs it before the first write. */
  const rememberDailyLeft = (/** @type {number | null} */ left) => {
    if (left != null) real.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('daily_left', ?)", [JSON.stringify({ left, day: now().slice(0, 10) })]);
  };
  /** @type {{ wc: import('../queue/writeclient.js').WriteClient, real: unknown } | null} */
  let writer = null;

  const app = {
    appVersion: o.appVersion ?? '0.0.0',
    dataDir,
    /** The parent folder of every client's data folder, read only (clients overview). */
    clientsDir: o.clientsDir ? resolve(o.clientsDir) : null,
    cloudWarning: dataDir && CLOUD_HINTS.some((r) => r.test(dataDir)) ? CLOUD_WARNING : null,
    hasToken: Boolean(token),
    /** The CRM this install reads: 'pipedrive', 'hubspot', 'attio' or 'close'. */
    crmKind: crmKindOpt,
    // Follow-up tasks (v2) go to Pipedrive only: the other CRMs are read only.
    // and never on a folder that holds another CRM's data: its local ids are not Pipedrive's.
    get writesEnabled() { return Boolean(o.writes) && crmKindOpt === 'pipedrive' && [null, 'pipedrive'].includes(heldCrm(real)); },
    now,
    /** The write client: tasks only. Null when writes are off, there's no token, or the demo is on screen. */
    writeClient() {
      if (!app.writesEnabled || !token || view !== 'real') return null;
      // One client for the session: calls stay one at a time, 250 ms apart, and it keeps the last
      // x-daily-requests-left. A new day starts from what the last sync saw today, if anything.
      if (!writer || writer.real !== real) {
        const saved = real.all("SELECT value FROM meta WHERE key = 'daily_left'")[0];
        const d = saved ? JSON.parse(String(saved.value)) : null;
        const wc = createWriteClient({
          token: /** @type {string} */ (token), fetch: o.fetch, gapMs: o.writeGapMs, timeoutMs: o.writeTimeoutMs,
          dailyLeft: d && d.day === now().slice(0, 10) ? Number(d.left) : null,
          today: now,
          // Only a task the append-only ledger shows we made.
          madeByUs: (id) => real.all("SELECT response_json FROM ledger WHERE call = 'create'").some((r) => {
            try { return Number(JSON.parse(String(r.response_json))?.id) === id; } catch { return false; }
          }),
        });
        writer = { wc, real };
      }
      return writer.wc;
    },
    sync,
    get view() { return view; },
    /** @param {'demo' | 'real'} v */
    setView(v) { view = v; },
    get real() { return real; },
    async demoDb() {
      if (!demo) {
        demo = await openDb(':memory:');
        loadDemo(demo);
      }
      return demo;
    },
    /** The database on screen. */
    async db() {
      return view === 'demo' ? app.demoDb() : real;
    },
    /** Read everything from Pipedrive into the founder's database. Resumable. */
    /** The last Pipedrive read finished (survives a restart, unlike sync.status). */
    syncDone() {
      if (sync.running) return false;
      const r = real.all('SELECT status FROM sync_runs WHERE source = ? ORDER BY id DESC LIMIT 1', [crmKindOpt])[0];
      return r?.status === 'done';
    },
    async syncNow() {
      if (!token) {
        Object.assign(sync, { running: false, status: 'stopped', error: 'no_token', message: copy.no_token });
        return sync;
      }
      if (syncing) {
        await syncing;
        return sync;
      }
      // One CRM per data folder: ids from two CRMs would collide, and settings, dismissals and
      // scans would carry across. A folder that holds another CRM's data is left as it is.
      const held = heldCrm(real);
      if (held && held !== crmKindOpt) {
        Object.assign(sync, { running: false, status: 'stopped', error: 'other_crm', message: otherCrmCopy(held, crmKindOpt) });
        log('sync.other_crm', { held, wanted: crmKindOpt });
        return sync;
      }
      Object.assign(sync, { running: true, status: 'running', error: null, message: null });
      if (crmKindOpt !== 'pipedrive') {
        // HubSpot, Attio, Close: one full read, read only (server/crm/sync.js).
        syncing = (async () => {
          const connector = await loadConnector(crmKindOpt);
          const client = connector.createClient({ token: /** @type {string} */ (token), fetch: o.fetch, sleep: o.sleep });
          return syncCrm(connector, client, real, { now });
        })().then((r) => {
          Object.assign(sync, { running: false, status: r.status, error: r.error ?? null, message: r.error ? copy[r.error] ?? copy.api_error : null, records: r.records, tokens: r.tokens });
        }, (e) => {
          const code = String(/** @type {any} */ (e).code ?? 'api_error');
          Object.assign(sync, { running: false, status: 'stopped', error: code, message: copy[code] ?? copy.api_error });
        }).finally(() => { syncing = null; });
        await syncing;
        return sync;
      }
      const client = createClient({ token: /** @type {string} */ (token), fetch: o.fetch, gapMs: o.fetch ? 0 : 100 });
      syncing = (async () => {
        // The company domain makes the "Open in Pipedrive" links. One call, kept in meta.
        // me_checked 2: the currency is kept too, so installs from before ask once more.
        if (real.all("SELECT value FROM meta WHERE key = 'me_checked'")[0]?.value !== '2') {
          const me = await client.get('/api/v1/users/me');
          const domain = String(me?.data?.company_domain ?? '');
          if (/^[a-z0-9-]{1,63}$/i.test(domain)) real.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('pipedrive_company', ?)", [domain]);
          // First name of the token's user: "Added by Salvage after Jo said yes". Kept locally only.
          const first = String(me?.data?.name ?? '').trim().split(/\s+/)[0];
          if (first) real.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('me_name', ?)", [first.slice(0, 40)]);
          // The user's default currency: the fallback for the base currency (see accountCurrency).
          const cur = String(me?.data?.default_currency ?? '').toUpperCase();
          if (/^[A-Z]{3}$/.test(cur)) real.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('pipedrive_currency', ?)", [cur]);
          real.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('me_checked', '2')");
        }
        const r = await syncPipedrive(client, real, { now });
        if (r.status === 'done') {
          await readLabels(client, real);
          real.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('crm', 'pipedrive')");
        }
        rememberDailyLeft(client.stats.daily_left);
        writer = null; // the next write starts from what this sync saw
        return r;
      })().then((r) => {
        Object.assign(sync, { running: false, status: r.status, error: r.error ?? null, message: r.error ? SYNC_COPY[/** @type {keyof typeof SYNC_COPY} */ (r.error)] ?? SYNC_COPY.api_error : null, records: r.records, tokens: r.tokens });
      }, (e) => {
        const code = String(/** @type {any} */ (e).code ?? 'api_error');
        Object.assign(sync, { running: false, status: 'stopped', error: code, message: SYNC_COPY[/** @type {keyof typeof SYNC_COPY} */ (code)] ?? SYNC_COPY.api_error });
      }).finally(() => { syncing = null; });
      await syncing;
      return sync;
    },
    /**
     * run_scan: sync, then scan when Quick setup is done. Never a reveal on an unfinished sync.
     * @returns {Promise<{ state: 'scanned' | 'needs_setup' | 'stopped', scan_id?: number, message?: string | null }>}
     */
    async runScan() {
      const s = await app.syncNow();
      if (!app.syncDone()) return { state: 'stopped', message: s.message };
      if (!currentSettings(real)) return { state: 'needs_setup' };
      alignCurrency(real, now());
      const id = scanAndSave(real, { now: now(), sources: [crmKindOpt] });
      view = 'real';
      return { state: 'scanned', scan_id: id };
    },
    /** Delete all data: the database, its journals and report.html. Says what's left. */
    async deleteAll() {
      if (syncing) await syncing;
      // Swap to a fresh in-memory database first, so a request mid-delete never meets a closed one.
      const old = real;
      real = await openDb(':memory:');
      migrate(real);
      old.close();
      if (dataDir) {
        for (const f of readdirSync(dataDir)) {
          if (/^salvage\.sqlite(-wal|-shm|-journal|\.tmp-\d+)?$/.test(f) || f === 'report.html') rmSync(join(dataDir, f), { force: true });
        }
      }
      log('data.deleted', {});
      const fresh = await openDb(dbPath);
      migrate(fresh);
      if (dataDir && process.platform !== 'win32' && existsSync(dbPath)) chmodSync(dbPath, 0o600);
      const temp = real;
      real = fresh;
      temp.close();
      view = 'demo';
      Object.assign(sync, { running: false, status: null, error: null, message: null, records: 0, tokens: 0 });
      return { left: crmKindOpt === 'pipedrive' ? 'Revoke the token in Pipedrive (regenerate it).' : `Revoke the key in ${crmName(crmKindOpt)}.` };
    },
    async close() {
      real.close();
      demo?.close();
    },
  };
  return app;
}

/** @typedef {Awaited<ReturnType<typeof createApp>>} App */

/**
 * The CRM whose data a folder holds: what the last read wrote, else Pipedrive if there are deals
 * (folders from before 0.1.5), else none.
 * @param {import('../db/engine.js').Db} db
 * @returns {string | null}
 */
export function heldCrm(db) {
  const v = db.all("SELECT value FROM meta WHERE key = 'crm'")[0]?.value;
  if (v != null) return String(v);
  return Number(db.all('SELECT count(*) AS n FROM deals')[0].n) > 0 ? 'pipedrive' : null;
}

/** @param {string} held @param {string} wanted */
export const otherCrmCopy = (held, wanted) => `This data folder holds your ${crmName(held)} scan. To scan ${crmName(wanted)}, use Delete all data first, or pick another data folder.`;

/** @param {import('../db/engine.js').Db} db @param {string} sql */
const db1 = (db, sql) => {
  const r = db.all(sql)[0];
  return r ? Object.values(r)[0] : undefined;
};

/**
 * The label options on people and companies (names for Quick setup step 4). Two calls, kept in meta.
 * @param {import('../pipedrive/client.js').PipedriveClient} client @param {import('../db/engine.js').Db} db
 */
async function readLabels(client, db) {
  /** @type {Record<string, { id: number, label: string }[]>} */
  const out = {};
  for (const [kind, path] of [['person', '/api/v1/personFields'], ['org', '/api/v1/organizationFields']]) {
    const fields = (await client.get(path)).data ?? [];
    const field = fields.find((/** @type {any} */ f) => f.key === 'label_ids' || f.key === 'label');
    out[kind] = (field?.options ?? []).filter((/** @type {any} */ o) => Number.isInteger(o.id)).map((/** @type {any} */ o) => ({ id: o.id, label: String(o.label ?? '') }));
  }
  db.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('labels', ?)", [JSON.stringify(out)]);
}
