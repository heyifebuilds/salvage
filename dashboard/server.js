// Localhost dashboard. Lives inside the MCP server process.
// 127.0.0.1 only, random port. Host must be ours (DNS rebinding). A one-time link token is swapped
// for an HttpOnly, SameSite=Strict cookie. Origin checked on every POST. No CORS. CSP default-src 'self'.
// The API returns JSON; the page renders every CRM string as text.

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { log } from '../server/log.js';
import { sanitiseUntrusted } from '../server/util/untrusted.js';
import { toCsv } from '../server/util/csv.js';
import { latestScanId, findingsOf, revealModel, leakRows, repTotals, dealContext, dismissFinding, scanSummary, DISMISS_REASONS, DISCLAIMER } from '../server/view/report.js';
import { crmName } from '../server/crm/names.js';
import { applyReasonField } from '../server/crm/derive.js';
import { setupProposal, saveSettings, scanAndSave, currentSettings, accountCurrency } from '../server/app/scanner.js';
import { GET_HELP } from '../server/view/get-help.js';
import { defaultSettings, LOST_GROUPS } from '../server/settings/schema.js';
import * as actions from '../server/queue/actions.js';
import { PipedriveError } from '../server/pipedrive/client.js';
import { reviewFromDb } from '../server/review/load.js';
import { runReview, reviewAskErrors, REVIEW_VIEWS } from '../server/review/run.js';
import { clientsOverview } from '../server/review/clients.js';

const STATIC_DIR = fileURLToPath(new URL('./static/', import.meta.url));

/** Served files. Fonts are bundled: never a CDN. */
const FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.css': ['app.css', 'text/css; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/salvage.svg': ['salvage.svg', 'image/svg+xml'],
  '/salvage-icon.svg': ['salvage-icon.svg', 'image/svg+xml'],
  '/chev.svg': ['chev.svg', 'image/svg+xml'],
  '/fonts/funnel-display.woff2': ['fonts/funnel-display.woff2', 'font/woff2'],
  '/fonts/funnel-sans.woff2': ['fonts/funnel-sans.woff2', 'font/woff2'],
  '/fonts/ibm-plex-mono-400.woff2': ['fonts/ibm-plex-mono-400.woff2', 'font/woff2'],
  '/fonts/ibm-plex-mono-500.woff2': ['fonts/ibm-plex-mono-500.woff2', 'font/woff2'],
};

const HEADERS = {
  'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

const COOKIE = 'salvage_session';
const MAX_BODY = 16 * 1024;
/** A link from Claude works once, within 15 minutes; a session lasts 12 hours (Security pass, 14 Dec). */
export const LIFETIMES = { link_ms: 15 * 60_000, session_ms: 12 * 3_600_000, max_links: 50, max_sessions: 20 };

/**
 * @param {{ app: import('../server/app/state.js').App, status?: () => Record<string, unknown>, clock?: () => number }} opts
 */
export async function startDashboard({ app, status, clock = Date.now }) {
  let expectedHost = '';
  /** @type {Map<string, number>} one-time link tokens not yet used, with when each expires */
  const linkTokens = new Map();
  /** @type {Map<string, number>} live session ids, with when each expires */
  const sessions = new Map();
  /** Drop what has expired; past the cap, drop the oldest. @param {Map<string, number>} m @param {number} max */
  const prune = (m, max) => {
    const t = clock();
    for (const [k, exp] of m) if (exp <= t) m.delete(k);
    while (m.size > max) m.delete(/** @type {string} */ (m.keys().next().value));
  };
  /** One write at a time, whoever clicks (Spec: one per click, never parallel). */
  let writing = false;

  /** @param {import('node:http').ServerResponse} res @param {number} code @param {unknown} body @param {Record<string, string>} [extra] */
  const json = (res, code, body, extra = {}) => {
    res.writeHead(code, { ...HEADERS, 'Content-Type': 'application/json; charset=utf-8', ...extra });
    // CRM text is stripped of invisible characters and capped here too, not only for Claude.
    res.end(JSON.stringify(sanitiseUntrusted(body)));
  };

  /** @param {import('node:http').IncomingMessage} req */
  const session = (req) => {
    const m = /(?:^|;\s*)salvage_session=([A-Za-z0-9_-]{43})/.exec(req.headers.cookie ?? '');
    if (!m) return false;
    prune(sessions, LIFETIMES.max_sessions);
    for (const s of sessions.keys()) if (safeEq(s, m[1])) return true;
    return false;
  };

  /** @param {import('node:http').IncomingMessage} req @returns {Promise<any>} */
  const body = (req) => new Promise((resolveBody, reject) => {
    let size = 0;
    /** @type {Buffer[]} */
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('Too big'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolveBody(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch {
        reject(Object.assign(new Error('Bad JSON'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });

  const server = createServer(async (req, res) => {
    try {
      // DNS rebinding guard: only answer to our own host:port.
      if (req.headers.host !== expectedHost) return void res.writeHead(421, HEADERS).end();
      const url = new URL(req.url ?? '/', `http://${expectedHost}`);
      const path = url.pathname;

      if (req.method === 'POST') {
        if (req.headers.origin !== `http://${expectedHost}`) return json(res, 403, { error: 'bad_origin' });
        if (!/^application\/json(;|$)/.test(String(req.headers['content-type'] ?? ''))) return json(res, 415, { error: 'json_only' });
        if (!session(req)) return json(res, 401, { error: 'no_session' });
        const b = await body(req);
        if (b === null || typeof b !== 'object' || Array.isArray(b)) return json(res, 400, { error: 'bad_body' });
        return await post(path, b, res);
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') return void res.writeHead(405, HEADERS).end();

      // The link from Claude: swap its one-time token for a session cookie, then drop it from the URL.
      const t = url.searchParams.get('t');
      if (path === '/' && t) {
        prune(linkTokens, LIFETIMES.max_links);
        const ok = [...linkTokens.keys()].find((x) => safeEq(x, t));
        if (ok) {
          linkTokens.delete(ok);
          const sid = randomBytes(32).toString('base64url');
          sessions.set(sid, clock() + LIFETIMES.session_ms);
          prune(sessions, LIFETIMES.max_sessions);
          const focus = url.searchParams.get('focus');
          res.writeHead(303, { ...HEADERS, 'Set-Cookie': `${COOKIE}=${sid}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${LIFETIMES.session_ms / 1000}`, Location: `/${focus && /^[a-z0-9-]{1,20}$/.test(focus) ? `#${focus}` : ''}` });
          return void res.end();
        }
      }

      if (path.startsWith('/api/')) {
        if (!session(req)) return json(res, 401, { error: 'no_session' });
        return await get(path, url.searchParams, res);
      }
      const file = FILES[/** @type {keyof typeof FILES} */ (path)];
      if (!file) return void res.writeHead(404, HEADERS).end();
      const data = await readFile(join(STATIC_DIR, file[0]));
      res.writeHead(200, { ...HEADERS, 'Content-Type': file[1] });
      res.end(req.method === 'HEAD' ? undefined : data);
    } catch (e) {
      const err = /** @type {any} */ (e);
      log('dashboard.error', { code: String(err.code ?? err.status ?? 'error') });
      if (!res.headersSent) json(res, err.status ?? 500, { error: err.code ?? 'error' });
      else res.end();
    }
  });

  /** @param {string} path @param {URLSearchParams} q @param {import('node:http').ServerResponse} res */
  async function get(path, q, res) {
    const db = await app.db();
    const scanId = latestScanId(db);
    if (path === '/api/state') {
      return json(res, 200, {
        view: app.view,
        demo: app.view === 'demo',
        has_token: app.hasToken,
        has_real_scan: latestScanId(app.real) != null,
        setup_done: currentSettings(app.real) != null,
        scan_id: scanId,
        sync: app.sync,
        cloud_warning: app.cloudWarning,
        version: app.appVersion,
        writes: app.writesEnabled,
        clients: Boolean(app.clientsDir),
        crm: crmName(app.crmKind),
        crm_kind: app.crmKind,
        ...(status ? { status: status() } : {}),
      });
    }
    if (path === '/api/demo-peek') {
      const demo = await app.demoDb();
      return json(res, 200, revealModel(demo, /** @type {number} */ (latestScanId(demo))));
    }
    if (path === '/api/reveal') return scanId == null ? json(res, 404, { error: 'no_scan' }) : json(res, 200, revealModel(db, scanId));
    if (path === '/api/leaks') {
      if (scanId == null) return json(res, 404, { error: 'no_scan' });
      const owner = q.get('owner');
      const s = scanSummary(db, scanId);
      const reps = db.all('SELECT id, name FROM users ORDER BY name').map((u) => ({ id: Number(u.id), name: u.name == null ? `User ${u.id}` : String(u.name) }));
      return json(res, 200, {
        summary: s,
        disclaimer: DISCLAIMER,
        reps,
        per_rep: repTotals(db, scanId, { rule_id: q.get('rule') || undefined, bucket: q.get('bucket') || undefined }),
        ...leakRows(db, scanId, { rule_id: q.get('rule') || undefined, bucket: q.get('bucket') || undefined, owner_id: owner ? Number(owner) : undefined, limit: Number(q.get('limit') || 500) }),
      });
    }
    const dm = /^\/api\/deal\/(\d{1,12})$/.exec(path);
    if (dm) {
      const ctx = dealContext(db, Number(dm[1]), scanId);
      return ctx ? json(res, 200, ctx) : json(res, 404, { error: 'not_found' });
    }
    if (path === '/api/clients') {
      // Every client's last scan, read only, one row each. Folder names are the leader's own.
      if (!app.clientsDir) return json(res, 404, { error: 'not_set_up' });
      return json(res, 200, await clientsOverview(app.clientsDir, { now: app.now() }));
    }
    if (path === '/api/review' || path === '/api/review.csv') {
      // The pipeline review, from the local database: the same counting as the pipeline_review tool.
      const loaded = reviewFromDb(db);
      if (!loaded) return json(res, 404, { error: 'no_scan' });
      const csv = path === '/api/review.csv';
      const view = csv ? 'board' : q.get('view') || 'all';
      if (!(/** @type {readonly string[]} */ (REVIEW_VIEWS)).includes(view)) return json(res, 400, { error: 'bad_view' });
      const num = (/** @type {string} */ k) => (q.get(k) ? Number(q.get(k)) : undefined);
      /** @type {any} */
      const ask = { view, since: q.get('since') || undefined, since_days: num('since_days'), from: q.get('from') || undefined, to: q.get('to') || undefined, target: num('target'), min_value: num('min_value'), owner: q.get('owner') || undefined };
      const errors = reviewAskErrors(ask, loaded.input.asOf);
      if (errors.length) return json(res, 400, { error: 'bad_ask', errors });
      const r = runReview(loaded.input, { mode: 'full', crm: loaded.crm, demo: loaded.demo, url: loaded.url }, ask);
      if (csv) {
        res.writeHead(200, { ...HEADERS, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="salvage-board-${r.structured.board?.from ?? ''}-to-${r.structured.board?.to ?? ''}.csv"` });
        return void res.end(r.csv ?? '');
      }
      const owners = [...(loaded.input.owners ?? new Map())].map(([id, name]) => ({ id, name: { untrusted_text: name } }));
      // Deals the leak list also holds, so a review row can say so and link across.
      const scanId = latestScanId(db);
      /** @type {Record<string, string[]>} */
      const onLeakList = {};
      for (const f of scanId == null ? [] : findingsOf(db, scanId)) {
        if (f.deal_id == null || f.dismissed_reason || !['idle', 'leaking'].includes(f.bucket)) continue;
        (onLeakList[f.deal_id] ??= []).includes(f.rule_id) || onLeakList[f.deal_id].push(f.rule_id);
      }
      return json(res, 200, sanitiseUntrusted({ ...r.structured, owners, on_leak_list: onLeakList }));
    }
    if (path === '/api/setup') return json(res, 200, { ...setupProposal(app.real), groups: LOST_GROUPS, sync: app.sync, sync_done: app.syncDone() });
    if (path === '/api/ledger.csv') {
      // Every call Salvage made in Pipedrive, to keep before Delete all data (Spec: Delete and uninstall).
      res.writeHead(200, { ...HEADERS, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="salvage-ledger.csv"' });
      return void res.end(toCsv(ledgerCsvRows(app.real)));
    }
    // Get help: fixed words and one fixed link. Nothing from the scan or the CRM goes in it.
    if (path === '/api/help') return json(res, 200, GET_HELP);
    if (path === '/api/queue') {
      const off = writesOff();
      if (off) return json(res, off.code, off.body);
      return json(res, 200, { ...actions.queue(app.real, app.now()), can_send: app.writeClient() != null });
    }
    return json(res, 404, { error: 'not_found' });
  }

  /** @param {string} path @param {any} b @param {import('node:http').ServerResponse} res */
  async function post(path, b, res) {
    if (path === '/api/view') {
      if (b.view !== 'demo' && b.view !== 'real') return json(res, 400, { error: 'bad_view' });
      app.setView(b.view);
      if (b.view === 'demo') await app.demoDb();
      return json(res, 200, { view: app.view });
    }
    if (path === '/api/sync') {
      // Start it and answer at once; the page polls /api/state for progress.
      app.syncNow();
      return json(res, 202, { sync: app.sync });
    }
    if (path === '/api/setup') {
      // Never a first scan on a part-read CRM (Spec: a reveal runs only on a complete backfill).
      if (!app.syncDone()) return json(res, 409, { error: 'sync_not_done' });
      for (const k of ['stages', 'sellers', 'features', 'dnc_labels', 'customer_labels']) if (b[k] != null && !Array.isArray(b[k])) return json(res, 400, { error: `bad_${k}` });
      if (b.reasons != null && (typeof b.reasons !== 'object' || Array.isArray(b.reasons))) return json(res, 400, { error: 'bad_reasons' });
      return json(res, 200, applySetup(b));
    }
    if (path === '/api/setup/reason-field') {
      // The setup question for CRMs with no standard lost-reason field (Attio, Close): which field
      // holds it. Must be one the read listed; applied to the local copy at once, no new read.
      if (!app.syncDone()) return json(res, 409, { error: 'sync_not_done' });
      const fields = JSON.parse(String(app.real.all("SELECT value FROM meta WHERE key = 'crm_reason_fields'")[0]?.value ?? '[]'));
      const field = typeof b.field === 'string' ? b.field : '';
      if (field && !fields.some((/** @type {any} */ f) => f.key === field)) return json(res, 400, { error: 'bad_field' });
      app.real.tx(() => {
        app.real.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('crm_reason_field', ?)", [field]);
        applyReasonField(app.real, field);
      });
      return json(res, 200, { ok: true, field });
    }
    const dm = /^\/api\/findings\/(\d{1,12})\/dismiss$/.exec(path);
    if (dm) {
      if (typeof b.reason !== 'string' || !Object.hasOwn(DISMISS_REASONS, b.reason)) return json(res, 400, { error: 'bad_reason' });
      dismissFinding(await app.db(), Number(dm[1]), b.reason, app.now());
      return json(res, 200, { ok: true });
    }
    if (path.startsWith('/api/queue/')) return queuePost(path, b, res);
    if (path === '/api/delete') {
      if (b.confirm !== 'delete') return json(res, 400, { error: 'confirm' });
      // Tasks Salvage made stay in Pipedrive; the ledger is the only list of them. Offer it first.
      if (actions.ledgerRows(app.real).length && b.ledger_saved !== true) {
        return json(res, 409, { error: 'ledger_first', message: 'Save the ledger first: it lists the tasks Salvage added in Pipedrive. After this, undo stops working for them.' });
      }
      return json(res, 200, await app.deleteAll());
    }
    return json(res, 404, { error: 'not_found' });
  }

  /** v2 write-back is off in M1, and never runs on the demo. */
  function writesOff() {
    if (!app.writesEnabled) return { code: 404, body: { error: 'writes_off' } };
    if (app.view !== 'real') return { code: 409, body: { error: 'demo', message: 'Follow-ups work on your own Pipedrive, not the demo.' } };
    return null;
  }

  /** The approval queue. Errors carry our own fixed copy. @param {string} path @param {any} b @param {import('node:http').ServerResponse} res */
  async function queuePost(path, b, res) {
    const off = writesOff();
    if (off) return json(res, off.code, off.body);
    const db = app.real;
    const now = app.now();
    try {
      if (path === '/api/queue/propose') {
        if (!Number.isInteger(b.finding_id)) return json(res, 400, { error: 'bad_finding_id' });
        return json(res, 200, actions.propose(db, { finding_id: b.finding_id, source: 'founder', now }));
      }
      if (path === '/api/queue/plan10') return json(res, 200, { items: actions.planTop10(db, now) });
      if (path === '/api/queue/pause') {
        if (typeof b.on !== 'boolean') return json(res, 400, { error: 'bad_on' });
        actions.setPaused(db, b.on);
        return json(res, 200, { paused: actions.isPaused(db) });
      }
      const m = /^\/api\/queue\/(a_[0-9a-f]{10})\/(approve|reject|undo|refresh|company)$/.exec(path);
      if (!m) return json(res, 404, { error: 'not_found' });
      const [, id, verb] = m;
      // The founder's sole-trader confirmation: local only, nothing goes to Pipedrive.
      if (verb === 'company') {
        if (b.confirm !== true) return json(res, 400, { error: 'confirm' });
        return json(res, 200, actions.confirmCompany(db, id, now));
      }
      const wc = app.writeClient();
      if (verb === 'reject' || verb === 'refresh') {
        // A try that may have reached Pipedrive is looked up first, so its task keeps an undo.
        if (actions.unsettled(db, id)) {
          if (writing) return json(res, 409, { error: 'busy', message: 'Still adding the last one.' });
          writing = true;
          try {
            if (await actions.settle(db, wc, id, now)) return json(res, 200, { ...actions.view(db, id), settled: true });
          } finally {
            writing = false;
          }
        }
        return json(res, 200, verb === 'reject' ? actions.reject(db, id, now) : actions.refresh(db, id, now));
      }
      if (!wc) return json(res, 409, { error: 'no_token', message: 'Connect Pipedrive first.' });
      if (writing) return json(res, 409, { error: 'busy', message: 'Still adding the last one.' });
      writing = true;
      try {
        if (verb === 'approve') {
          if (typeof b.nonce !== 'string' || typeof b.hash !== 'string') return json(res, 400, { error: 'bad_approval' });
          return json(res, 200, await actions.approve(db, wc, id, { nonce: b.nonce, hash: b.hash, now }));
        }
        return json(res, 200, await actions.undo(db, wc, id, { confirm: b.confirm === true, now }));
      } finally {
        writing = false;
      }
    } catch (e) {
      const err = /** @type {any} */ (e);
      // Our own errors carry a status and fixed words. Anything else: a code only.
      if (Number.isInteger(err.status) && err.status >= 400 && err.status < 600 && !(err instanceof PipedriveError)) {
        return json(res, err.status, { error: String(err.code ?? 'error'), message: String(err.message) });
      }
      log('queue.error', { code: String(err.code ?? 'error') });
      return json(res, 502, { error: String(err.code ?? 'error'), message: 'Pipedrive gave an error. Nothing more was sent.' });
    }
  }

  /** Quick setup answers → settings version → first scan. Ids must exist in the CRM. @param {any} b */
  function applySetup(b) {
    const db = app.real;
    const prop = setupProposal(db);
    const stageIds = new Set(prop.stages.map((s) => s.id));
    const userIds = new Set(prop.sellers.map((s) => s.id));
    const reasonSet = new Set(prop.reasons.map((r) => r.reason.untrusted_text));
    const base = currentSettings(db) ?? defaultSettings();
    /** @type {Record<string, string>} Reasons not on screen keep their earlier group. */
    const map = { ...base.lost_reasons.map };
    for (const [k, v] of Object.entries(b.reasons ?? {})) if (reasonSet.has(k) && LOST_GROUPS.includes(String(v))) map[k] = String(v);
    const earlier = new Map(base.features.map((f) => [f.name.toLowerCase(), f]));
    const features = (Array.isArray(b.features) ? b.features : []).slice(0, 10)
      .map((/** @type {any} */ f) => {
        const name = String(f?.name ?? '').trim().slice(0, 60);
        const had = earlier.get(name.toLowerCase());
        // A feature kept from before keeps its aliases; a new one starts with its own name.
        return { name, aliases: had ? had.aliases : [name.toLowerCase()], shipped_on: String(f?.shipped_on ?? '') };
      })
      .filter((/** @type {any} */ f) => f.name && /^\d{4}-\d{2}-\d{2}$/.test(f.shipped_on));
    // Money shows in the CRM's own currency. Rates are per base, so a new base starts with none.
    const currency = accountCurrency(db);
    const settings = {
      ...base,
      base_currency: currency,
      fx_rates: currency === base.base_currency ? base.fx_rates : {},
      stages: { proposal: (b.stages ?? []).map(Number).filter((/** @type {number} */ id) => stageIds.has(id)) },
      lost_reasons: { map },
      sellers: (b.sellers ?? []).map(Number).filter((/** @type {number} */ id) => userIds.has(id)),
      skips: {
        ...base.skips,
        dnc_person_label_ids: b.dnc_labels == null ? base.skips.dnc_person_label_ids : b.dnc_labels.map(Number).filter(Number.isInteger),
        customer_org_label_ids: b.customer_labels == null ? base.skips.customer_org_label_ids : b.customer_labels.map(Number).filter(Number.isInteger),
      },
      features,
    };
    try {
      const version = saveSettings(db, settings, new Date().toISOString());
      const scanId = scanAndSave(db, {});
      app.setView('real');
      return { ok: true, version, scan_id: scanId };
    } catch (e) {
      const err = /** @type {any} */ (e);
      if (err.code === 'settings_refused') return { ok: false, reasons: err.reasons };
      throw e;
    }
  }

  await new Promise((r) => server.listen(0, '127.0.0.1', () => r(undefined)));
  const addr = /** @type {import('node:net').AddressInfo} */ (server.address());
  expectedHost = `127.0.0.1:${addr.port}`;
  log('dashboard.listen', { port: addr.port });
  return {
    url: `http://${expectedHost}/`,
    /** A fresh link with a one-time token. @param {string} [focus] */
    link(focus) {
      const t = randomBytes(24).toString('base64url');
      linkTokens.set(t, clock() + LIFETIMES.link_ms);
      prune(linkTokens, LIFETIMES.max_links);
      return `http://${expectedHost}/?t=${t}${focus ? `&focus=${encodeURIComponent(focus)}` : ''}`;
    },
    close: () => new Promise((r) => server.close(() => r(undefined))),
  };
}

/** The ledger as rows for the CSV: when, what, which task and deal, whose yes, and a link. @param {import('../server/db/engine.js').Db} db */
function ledgerCsvRows(db) {
  const company = /** @type {any} */ (db.all("SELECT value FROM meta WHERE key = 'pipedrive_company'")[0])?.value;
  const host = company != null && /^[a-z0-9-]{1,63}$/i.test(String(company)) ? `https://${company}.pipedrive.com` : null;
  const parse = (/** @type {unknown} */ s) => { try { return s == null ? null : JSON.parse(String(s)); } catch { return null; } };
  const rows = actions.ledgerRows(db).map((r) => {
    const req = parse(r.request_json) ?? {};
    const resp = parse(r.response_json) ?? {};
    const deal = Number(req.deal_id ?? resp.deal_id) || null;
    return [r.at, r.call, r.action_id, Number(resp.id) || null, deal, req.subject ?? null, r.said_yes, host && deal ? `${host}/deal/${deal}` : null];
  });
  return [['at', 'call', 'action_id', 'activity_id', 'deal_id', 'subject', 'said_yes', 'pipedrive_link'], ...rows];
}

/** @param {string} a @param {string} b */
function safeEq(a, b) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
