// An in-memory stand-in for the Pipedrive sandbox, for the seed tests and --dry-run.
// It answers only the routes the seed uses, in the shapes the Spec relies on.

/** @param {{ withLabels?: boolean, now?: () => string, noDeletePermission?: boolean }} [opts] now: ISO time the fake stamps on writes */
export function fakePipedrive(opts = {}) {
  const now = opts.now ?? (() => new Date().toISOString().replace(/\.\d+Z$/, 'Z'));
  const v1 = (/** @type {string} */ iso) => iso.replace('T', ' ').replace('Z', '');
  const db = {
    users: [{ id: 1, name: 'Mikes (sandbox admin)', active_flag: true }, { id: 2, name: 'Sam Seller', active_flag: true }],
    pipelines: [{ id: 1, name: 'Pipeline' }],
    stages: [{ id: 1, name: 'Qualified', pipeline_id: 1 }, { id: 2, name: 'Proposal Made', pipeline_id: 1 }],
    personLabels: opts.withLabels === false ? [] : [{ id: 101, label: 'Do not contact' }],
    orgLabels: opts.withLabels === false ? [] : [{ id: 201, label: 'Customer' }],
    /** @type {any[]} */ orgs: [], /** @type {any[]} */ persons: [], /** @type {any[]} */ deals: [], /** @type {any[]} */ notes: [], /** @type {any[]} */ activities: [],
  };
  /** @type {string[]} */
  const calls = [];
  /** What x-daily-requests-left says; tests lower it. */
  const fake = { dailyLeft: 9000 };
  let nextId = 1000;
  const json = (/** @type {any} */ body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'x-daily-requests-left': String(fake.dailyLeft) } });
  /** @param {any[]} rows @param {URL} url */
  const page = (rows, url) => {
    const limit = Number(url.searchParams.get('limit') ?? 100);
    const start = Number(url.searchParams.get('cursor') ?? 0);
    const next = start + limit < rows.length ? String(start + limit) : null;
    return json({ success: true, data: rows.slice(start, start + limit), additional_data: { next_cursor: next } });
  };

  /** @type {typeof fetch} */
  const fetchFn = async (input, init = {}) => {
    const url = new URL(String(input));
    const method = init.method ?? 'GET';
    const path = url.pathname;
    calls.push(`${method} ${path}`);
    const body = init.body ? JSON.parse(String(init.body)) : {};
    const create = (/** @type {any[]} */ list, /** @type {any} */ row) => {
      const r = { id: nextId++, ...row };
      list.push(r);
      return json({ success: true, data: r });
    };
    if (method === 'GET' && path === '/api/v1/users') return json({ success: true, data: db.users });
    if (method === 'GET' && path === '/api/v1/users/me') return json({ success: true, data: { id: 1, company_domain: 'northwind-sandbox', name: 'Mikes Owner', default_currency: 'USD' } });
    if (method === 'GET' && path === '/api/v2/pipelines') return page(db.pipelines, url);
    if (method === 'GET' && path === '/api/v2/stages') return page(db.stages, url);
    if (method === 'GET' && path === '/api/v1/personFields') return json({ success: true, data: [{ id: 9001, key: 'label_ids', options: db.personLabels }] });
    if (method === 'GET' && path === '/api/v1/organizationFields') return json({ success: true, data: [{ id: 9002, key: 'label_ids', options: db.orgLabels }] });
    const field = /^\/api\/v1\/(personFields|organizationFields)\/(\d+)$/.exec(path);
    if (method === 'PUT' && field) {
      const list = field[1] === 'personFields' ? db.personLabels : db.orgLabels;
      const kept = body.options.filter((/** @type {any} */ o) => o.id != null);
      if (kept.length !== list.length) return json({ success: false, error: 'fake: options dropped' }, 400);
      for (const o of body.options) if (o.id == null) list.push({ id: nextId++, label: o.label, color: o.color });
      return json({ success: true, data: { id: Number(field[2]), key: 'label_ids', options: list } });
    }
    if (method === 'GET' && path === '/api/v2/organizations') return page(db.orgs, url);
    if (method === 'GET' && path === '/api/v2/persons') return page(db.persons, url);
    if (method === 'GET' && path === '/api/v2/deals') return page(db.deals.filter((d) => !d.is_archived), url);
    if (method === 'GET' && path === '/api/v2/deals/archived') return page(db.deals.filter((d) => d.is_archived), url);
    if (method === 'GET' && path === '/api/v2/activities') {
      const dealId = url.searchParams.get('deal_id');
      const since = url.searchParams.get('updated_since');
      return page(db.activities.filter((a) => !a.is_deleted && (!dealId || a.deal_id === Number(dealId)) && (!since || String(a.update_time ?? a.add_time) >= since)), url);
    }
    const act = /^\/api\/v2\/activities\/(\d+)$/.exec(path);
    if (act) {
      const a = db.activities.find((x) => x.id === Number(act[1]));
      if (method === 'GET') return a ? json({ success: true, data: a }) : json({ success: false }, 404);
      if (method === 'DELETE') {
        if (opts.noDeletePermission) return json({ success: false, error: 'You do not have permission' }, 403);
        if (!a || a.is_deleted) return json({ success: false }, 404);
        a.is_deleted = true;
        a.update_time = now();
        return json({ success: true, data: { id: a.id } });
      }
    }
    if (method === 'GET' && path === '/api/v1/notes') {
      const limit = Number(url.searchParams.get('limit') ?? 100);
      const start = Number(url.searchParams.get('start') ?? 0);
      const more = start + limit < db.notes.length;
      return json({ success: true, data: db.notes.slice(start, start + limit), additional_data: { pagination: { start, limit, more_items_in_collection: more, next_start: more ? start + limit : undefined } } });
    }
    if (method === 'POST' && path === '/api/v2/stages') return create(db.stages, body);
    if (method === 'POST' && path === '/api/v2/organizations') return create(db.orgs, body);
    if (method === 'POST' && path === '/api/v2/persons') return create(db.persons, body);
    if (method === 'POST' && path === '/api/v2/deals') {
      const t = now();
      return create(db.deals, { add_time: t, update_time: t, stage_change_time: t, is_deleted: false, email_messages_count: 0, last_incoming_mail_time: null, last_outgoing_mail_time: null, ...body });
    }
    if (method === 'POST' && path === '/api/v1/notes') return create(db.notes, { ...body, add_time: body.add_time ?? v1(now()) });
    if (method === 'POST' && path === '/api/v2/activities') {
      const t = now();
      return create(db.activities, { ...body, add_time: t, update_time: t, marked_as_done_time: body.done ? t : null });
    }
    const m = /^\/api\/v2\/deals\/(\d+)$/.exec(path);
    if (method === 'PATCH' && m) {
      const d = db.deals.find((x) => x.id === Number(m[1]));
      if (!d) return json({ success: false }, 404);
      const t = now();
      if (body.stage_id != null && body.stage_id !== d.stage_id) d.stage_change_time = t;
      Object.assign(d, body, { update_time: t });
      return json({ success: true, data: d });
    }
    return json({ success: false, error: `fake: no route ${method} ${path}` }, 404);
  };
  return { fetch: fetchFn, db, calls, set dailyLeft(n) { fake.dailyLeft = n; }, get dailyLeft() { return fake.dailyLeft; } };
}
