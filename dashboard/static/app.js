// Salvage dashboard. Every string from the CRM is set as text (textContent), never as HTML:
// this file never uses innerHTML, insertAdjacentHTML or document.write. A test checks that.

/**
 * Make an element. Children may be strings (always text), nodes, or false/null (skipped).
 * @param {string} tag @param {Record<string, any>} [attrs] @param {...any} kids
 */
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') Object.assign(el.style, v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
/** untrusted_text → plain text */
const ut = (/** @type {any} */ v) => (v && typeof v === 'object' ? String(v.untrusted_text ?? '') : String(v ?? ''));
const main = /** @type {HTMLElement} */ (document.getElementById('main'));

/** @param {string} path */
async function api(path, body) {
  const res = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error ?? `HTTP ${res.status}`), { status: res.status, data });
  return data;
}

/** @type {any} */
let state = null;
async function loadState() {
  state = await api('/api/state');
  document.getElementById('demo')?.classList.toggle('hidden', !state.demo);
  // The data folder syncs to the cloud: say so on every screen (Spec: Security, data folder).
  document.getElementById('cloud')?.classList.toggle('hidden', !state.cloud_warning);
  const ct = document.getElementById('cloudtext');
  if (ct) ct.textContent = state.cloud_warning ?? '';
  for (const id of ['navq', 'navq2']) document.getElementById(id)?.classList.toggle('hidden', !state.writes || state.demo);
  for (const id of ['navc', 'navc2']) document.getElementById(id)?.classList.toggle('hidden', !state.clients);
  const sync = /** @type {HTMLElement} */ (document.getElementById('sync'));
  sync.textContent = state.demo ? 'Demo' : state.sync.running ? `Reading ${state.crm}…` : state.has_real_scan ? state.crm : '';
}

const mark = (/** @type {string} */ bucket) => h('i', { class: `mk ${bucket === 'leaking' ? 'leak' : bucket === 'idle' ? 'idle' : 'flag'}`, 'aria-hidden': 'true' });
const conf = (/** @type {string} */ c) => {
  const n = c === 'High' ? 3 : c === 'Medium' ? 2 : 1;
  return h('span', { class: 'conf', title: `${c} confidence`, 'aria-label': `${c} confidence` }, [1, 2, 3].map((i) => h('i', { class: i <= n ? 'on' : '' })));
};
const split = (/** @type {number} */ leaking, /** @type {number} */ idle, /** @type {string} */ height) => {
  const total = leaking + idle || 1;
  const lf = h('i', { class: 'lf' });
  lf.style.width = `${(100 * leaking) / total}%`;
  const el = h('div', { class: 'split' }, leaking ? lf : null, h('i', { class: 'if' }));
  if (height) el.style.height = height;
  return el;
};
/** Whole units in the scan's currency, the same as server/money/format.js. */
const money = (/** @type {number} */ pence, /** @type {string} */ currency) => new Intl.NumberFormat('en-GB', { style: 'currency', currency: /^[A-Z]{3}$/.test(currency) ? currency : 'GBP', currencyDisplay: 'narrowSymbol', minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(Math.round(pence / 100));

// ---------- screens ----------

async function welcome() {
  const demoReveal = await api('/api/demo-peek');
  const connectMsg = h('p', { class: 'errl' });
  return h('div', { class: 'wl' },
    h('div', { class: 'intro' }, h('h2', { class: 'h' }, 'See which stalled and lost deals to reopen, in your currency.')),
    state.cloud_warning && h('p', { class: 'warn' }, state.cloud_warning),
    h('div', { class: 'paths' },
      h('div', { class: 'plate' },
        h('span', { class: 'ml' }, 'Try the demo · 2 minutes'),
        h('div', { class: 'peek' }, h('span', { class: 'ml' }, 'Northwind Ledger · made up'), h('span', { class: 'num' }, demoReveal.big), split(demoReveal.split.leaking_pence, demoReveal.split.idle_pence, '7px')),
        h('div', { class: 'btns' }, h('button', { class: 'fbtn sheen', type: 'button', onclick: async () => { await api('/api/view', { view: 'demo' }); location.hash = '#reveal'; } }, 'See the demo scan'), h('span', { class: 'small' }, 'No key needed'))),
      h('div', { class: 'plate' },
        h('span', { class: 'ml' }, 'Scan yours · 2 minutes'),
        h('ol', { class: 'steps' }, (KEY_STEPS[state.crm_kind] ?? KEY_STEPS.pipedrive).map((/** @type {string} */ t) => h('li', {}, t))),
        h('p', { class: 'say' }, state.writes && state.crm_kind === 'pipedrive' ? 'This token can do anything you can do in Pipedrive. Salvage reads with it, and adds a follow-up task only after you say yes. The code is open to check.' : `This key can see what its owner can see in ${state.crm}. This app only reads with it, and the code is open to check.`),
        h('div', { class: 'btns' },
          h('button', { class: 'fbtn sheen', type: 'button', onclick: async () => {
            if (state.has_real_scan) { await api('/api/view', { view: 'real' }); location.hash = '#reveal'; return; }
            if (!state.has_token) { connectMsg.textContent = 'No token yet. Add it in Claude Desktop: Settings, Desktop app, Extensions, Salvage. Then ask Claude to run your scan.'; return; }
            await api('/api/view', { view: 'real' });
            await api('/api/sync', {});
            location.hash = '#setup';
          } }, state.has_real_scan ? 'Open your scan' : 'Connect'),
          h('details', { class: 'stuck' }, h('summary', {}, 'Stuck?'), h('dl', {},
            h('dt', {}, 'No API tab'), h('dd', {}, 'Your admin needs to switch on API for you: Settings, Manage users, Permission sets, tick use API.'),
            h('dt', {}, "Only some reps' deals show"), h('dd', {}, 'A token sees what its owner can see. Use an admin\'s token to scan the whole team.'),
            state.crm_kind === 'pipedrive' && [h('dt', {}, 'Several Pipedrive companies'), h('dd', {}, 'Each company has its own token. The link opens the last company you used.')],
            h('dt', {}, 'Token rejected'), h('dd', {}, "That token didn't work. Copy it again from the API page. Only one token is active at a time.")))),
        connectMsg)),
    h('div', { class: 'opt' },
      h('span', {}, mark('idle'), 'Stripe key ', h('span', { class: 'ml' }, 'optional · adds billing checks · next version')),
      h('span', {}, mark('idle'), 'Changelog ', h('span', { class: 'ml' }, 'optional · in Quick setup')),
      h('span', { class: 'foot', style: { marginLeft: 'auto' } }, 'Runs on your machine. Nothing leaves it.')));
}

/** How to get a read key, per CRM. HubSpot, Attio and Close are not yet checked against a real account. */
const KEY_STEPS = {
  pipedrive: ['In Pipedrive, click your name at the top right, then Company settings.', 'Click Personal preferences, then API. Or open app.pipedrive.com/settings/api.', 'Copy your token.', 'Paste it into Claude Desktop when it asks, or in Settings, Desktop app, Extensions, Salvage.'],
  hubspot: ['In HubSpot, an admin goes to Settings, Integrations, Service Keys and makes a key. An existing private app token works too (new private apps stopped on 26 Oct 2026).', 'Give it read scopes only: deals, companies, contacts, owners, notes, tasks, calls and meetings. Email is optional.', 'Copy its token.', 'Paste it into Claude Desktop as the HubSpot token, in Settings, Desktop app, Extensions, Salvage.'],
  attio: ['In Attio, an admin opens Workspace settings, Developers.', 'Create an access token with read scopes only: records, object configuration, notes, tasks, user management.', 'Copy the token.', 'Paste it into Claude Desktop as the Attio token, in Settings, Desktop app, Extensions, Salvage.'],
  close: ['In Close, go to Settings, Developer, API keys.', 'Create a new API key.', 'Copy the key.', 'Paste it into Claude Desktop as the Close API key, in Settings, Desktop app, Extensions, Salvage.'],
};

/** Quick setup: shown while the backfill runs, then the answers. */
async function setup() {
  await api('/api/view', { view: 'real' });
  await loadState();
  const s = await api('/api/setup');
  const sync = s.sync;
  const wrap = h('div', { class: 'qs' });
  const read = h('div', { class: 'bf' },
    h('div', { class: 'bfl' }, h('span', {}, 'Read ', h('b', { class: 'num' }, s.counts.deals.toLocaleString('en-GB')), ' deals, ', h('b', { class: 'num' }, s.counts.activities.toLocaleString('en-GB')), ' activities, ', h('b', { class: 'num' }, s.counts.notes.toLocaleString('en-GB')), ' notes')),
    h('span', { class: 'ml' }, sync.running ? `Reading ${s.crm}…` : s.sync_done ? 'Read in full' : sync.message ?? ''));
  wrap.append(h('div', { class: 'qshd' }, h('div', {}, h('span', { class: 'ml' }, 'Quick setup · about 3 minutes'), h('h2', { class: 'h', style: { marginTop: '10px' } }, 'Check how we read your CRM.')), read));
  if (!s.sync_done) {
    if (sync.message) wrap.append(h('p', { class: 'warn' }, sync.message));
    if (sync.running) setTimeout(() => { if (location.hash === '#setup') route(); }, 2000);
    if (!sync.running && !sync.message) wrap.append(h('button', { class: 'fbtn sheen', type: 'button', onclick: async () => { await api('/api/sync', {}); route(); } }, `Read ${s.crm}`));
    // No setup on a part-read CRM: the scan would miss activities and opt-outs.
    return wrap;
  }
  const toggle = (/** @type {boolean} */ on, /** @type {string} */ name) => {
    const input = h('input', { type: 'checkbox', 'aria-label': name });
    input.checked = on;
    return [h('label', { class: 'tg' }, input, h('span', { class: 'sw2' })), input];
  };
  const stageInputs = s.stages.map((/** @type {any} */ st) => { const [el, input] = toggle(st.waiting, ut(st.name)); return { id: st.id, el, input, name: ut(st.name) }; });
  const groupNames = { timing: 'Timing', budget: 'Budget', feature: 'Feature', competitor: 'Competitor', no_decision: 'No decision', do_not_contact: 'Do not contact', other: 'Other' };
  const reasonInputs = s.reasons.map((/** @type {any} */ r) => {
    const sel = h('select', { class: 'sel', 'aria-label': ut(r.reason) }, s.groups.map((/** @type {string} */ g) => h('option', { value: g }, groupNames[/** @type {keyof typeof groupNames} */ (g)] ?? g)));
    /** @type {HTMLSelectElement} */ (sel).value = r.group;
    return { reason: ut(r.reason), deals: r.deals, sel };
  });
  const sellerInputs = s.sellers.map((/** @type {any} */ u) => { const [el, input] = toggle(u.sells, u.name); return { ...u, el, input }; });
  /** @type {{ name: string, shipped_on: string }[]} */
  const features = s.features.map((/** @type {any} */ f) => ({ name: f.name, shipped_on: f.shipped_on }));
  const ft = h('ul', { class: 'ft' });
  const drawFeatures = () => {
    ft.replaceChildren(...features.map((f, i) => h('li', {}, h('span', {}, f.name), h('span', { class: 'num' }, f.shipped_on.slice(0, 7)), h('button', { class: 'txt', type: 'button', onclick: () => { features.splice(i, 1); drawFeatures(); } }, 'Remove'))));
    count.textContent = `${features.length} of 10`;
  };
  const fname = /** @type {HTMLInputElement} */ (h('input', { class: 'in', type: 'text', placeholder: 'Add a feature, e.g. Slack alerts', 'aria-label': 'Feature name', maxlength: '60' }));
  const fmonth = /** @type {HTMLInputElement} */ (h('input', { class: 'in', type: 'month', 'aria-label': 'Month it shipped' }));
  const count = h('span', { class: 'ml' });
  const err = h('p', { class: 'errl' });
  const labelSel = (/** @type {any[]} */ opts, /** @type {string} */ one, /** @type {string} */ what) => {
    const sel = /** @type {HTMLSelectElement} */ (h('select', { class: 'sel', 'aria-label': what }, h('option', { value: '' }, 'None'), opts.map((o) => h('option', { value: String(o.id) }, `${ut(o.name)} · ${o.count} ${o.count === 1 ? one : what}`))));
    sel.value = String(opts.find((o) => o.chosen)?.id ?? '');
    return sel;
  };
  // Attio and Close: which field holds the lost reason. A new pick reloads the reasons below.
  const rf = s.reason_field;
  const rfSel = rf && /** @type {HTMLSelectElement} */ (h('select', { class: 'sel', 'aria-label': rf.question, onchange: async (/** @type {any} */ e) => { await api('/api/setup/reason-field', { field: e.target.value }); route(); } },
    h('option', { value: '' }, s.crm === 'Close' ? 'The lost status name' : 'None of these'), rf.options.map((/** @type {any} */ o) => h('option', { value: o.key }, ut(o.title)))));
  if (rfSel) rfSel.value = rf.chosen ?? '';
  const dncSel = labelSel(s.labels.dnc, 'person', 'people');
  const custSel = labelSel(s.labels.customer, 'company', 'companies');
  wrap.append(h('div', { class: 'qg' },
    h('div', { class: 'plate qc' }, h('div', { class: 'qct' }, h('span', { class: 'ml' }, '1 · Stages'), h('span', { class: 'small' }, 'Which mean "waiting on the buyer"?')),
      h('ul', { class: 'stg' }, stageInputs.map((/** @type {any} */ x) => h('li', {}, h('span', {}, x.name), x.el)))),
    h('div', { class: 'plate qc' }, h('div', { class: 'qct' }, h('span', { class: 'ml' }, '2 · Lost reasons')),
      rfSel && h('label', { class: 'lbl' }, h('span', {}, rf.question), rfSel),
      h('ul', { class: 'rsn' }, reasonInputs.length ? reasonInputs.map((/** @type {any} */ x) => h('li', {}, h('span', {}, x.reason, h('em', {}, ` ${x.deals}`)), x.sel)) : h('li', {}, 'No lost reasons recorded yet.'))),
    h('div', { class: 'plate qc' }, h('div', { class: 'qct' }, h('span', { class: 'ml' }, '3 · Who sells')),
      h('ul', { class: 'stg' }, sellerInputs.map((/** @type {any} */ x) => h('li', {}, h('span', {}, x.name, h('em', {}, `${x.deals} deals`)), x.el)))),
    h('div', { class: 'plate qc' }, h('div', { class: 'qct' }, h('span', { class: 'ml' }, '4 · Labels')),
      h('div', { class: 'lbl' },
        h('label', {}, h('span', {}, 'Never contact'), dncSel),
        h('label', {}, h('span', {}, 'Current customer'), custSel))),
    h('div', { class: 'plate qc wide' }, h('div', { class: 'qct' }, h('span', { class: 'ml' }, "5 · What you've shipped"), count), ft,
      h('div', { class: 'btns' }, fname, fmonth, h('button', { class: 'fbtn ghost sm', type: 'button', onclick: () => {
        if (!fname.value.trim() || !fmonth.value || features.length >= 10) return;
        features.push({ name: fname.value.trim(), shipped_on: `${fmonth.value}-01` });
        fname.value = '';
        drawFeatures();
      } }, 'Add')))));
  drawFeatures();
  wrap.append(h('div', { class: 'qsgo' }, h('button', { class: 'fbtn sheen', type: 'button', onclick: async () => {
    const r = await api('/api/setup', {
      stages: stageInputs.filter((/** @type {any} */ x) => x.input.checked).map((/** @type {any} */ x) => x.id),
      reasons: Object.fromEntries(reasonInputs.map((/** @type {any} */ x) => [x.reason, x.sel.value])),
      sellers: sellerInputs.filter((/** @type {any} */ x) => x.input.checked).map((/** @type {any} */ x) => x.id),
      dnc_labels: dncSel.value ? [Number(dncSel.value)] : [],
      customer_labels: custSel.value ? [Number(custSel.value)] : [],
      features,
    });
    if (!r.ok) { err.textContent = r.reasons.join('. '); return; }
    location.hash = '#reveal';
  } }, 'Approve and scan'), h('span', { class: 'small' }, state.setup_done ? 'Saves a new version.' : 'Saves version 1.'), err));
  return wrap;
}

async function reveal() {
  await loadState();
  if (state.scan_id == null) return h('div', { class: 'empty' }, h('h2', { class: 'h' }, 'No scan yet.'), h('a', { class: 'fbtn sheen', href: '#welcome' }, 'Start'));
  const r = await api('/api/reveal');
  const rv = h('div', { class: 'rv' });
  rv.append(h('div', {},
    h('span', { class: 'ml' }, r.label),
    r.big && h('div', { class: 'bn' }, r.big),
    h('p', { class: 'bs' }, r.rest),
    r.kind !== 'zero' && split(r.split.leaking_pence, r.split.idle_pence),
    r.kind !== 'zero' && h('div', { class: 'legend' },
      h('span', {}, mark('leaking'), h('span', { class: 'num' }, money(r.split.leaking_pence, r.currency)), h('em', {}, 'leaking now')),
      h('span', {}, mark('idle'), h('span', { class: 'num' }, money(r.split.idle_pence, r.currency)), h('em', {}, 'stalled')),
      h('span', {}, h('em', {}, 'from'), h('span', { class: 'num' }, r.under.split('from ')[1]?.split(' ')[0] ?? ''), h('em', {}, 'leaks'))),
    h('p', { class: 'real' }, r.assumption && h('span', {}, h('em', {}, `${r.assumption.label}: `), `${r.assumption.text} `, h('b', { class: 'num' }, r.assumption.amount), ` of the ${r.assumption.raw_total} total.`), r.untracked && h('span', { class: 'ut' }, r.untracked), r.flagged && h('span', {}, r.flagged)),
    r.fallback_notice && h('details', { class: 'stuck' }, h('summary', {}, `${r.fallback_notice} Why?`), h('p', { class: 'small' }, r.fallback_why)),
    r.kind !== 'zero' && h('p', { class: 'small disc' }, r.disclaimer)));
  if (r.small_lead) rv.append(h('p', { class: 'lead' }, r.small_lead));
  if (r.lines.length) {
    rv.append(h('div', { class: 'proof' }, r.lines.map((/** @type {any} */ l) => h('a', { class: 'pl sheen', href: `#leaks?rule=${l.rule_id}` }, mark(['B1', 'B3'].includes(l.rule_id) ? 'leaking' : 'idle'), h('span', { class: 'rc' }, l.rule_id), h('span', {}, l.text, h('small', { class: 'pn' }, `${l.deals.map((/** @type {any} */ d) => ut(d.title)).join(', ')}${l.more ? `, and ${l.more} more` : ''}`)), h('span', { class: 'num' }, l.money), h('span', { 'aria-hidden': 'true' }, '→')))));
    rv.append(h('div', { class: 'cta' }, h('a', { class: 'fbtn sheen', href: '#leaks?top=10' }, r.button), h('a', { class: 'fbtn ghost sheen', href: '#leaks' }, `See all ${r.under.split('from ')[1]?.split(' ')[0] ?? ''}`)));
  }
  const week = await thisWeek();
  if (week) rv.append(week);
  const notes = [...r.coverage.map((/** @type {any} */ c) => c.text), r.could_not_check, r.since_last].filter(Boolean);
  if (notes.length) rv.append(h('ul', { class: 'cov' }, notes.map((/** @type {string} */ t) => h('li', {}, t))));
  rv.append(h('div', { class: 'hold' },
    h('div', { class: 'hr' }, h('i'), h('s')),
    h('h3', { class: 'h' }, "What's holding this back"),
    h('div', { class: 'causes' }, r.causes.map((/** @type {any} */ c) => h('div', { class: 'plate cause' }, h('b', {}, c.cause), h('span', {}, c.fix)))),
    h('div', { class: 'close' }, h('p', {}, r.close, h('small', {}, r.close_small)),
      h('div', { class: 'btns' }, h('a', { class: 'fbtn ghost sm sheen', href: '#help' }, 'Get help with these'), h('a', { class: 'fbtn ghost sm sheen', href: '#leaks' }, 'Keep going on my own'))),
    h('span', { class: 'foot' }, r.footer),
    h('span', { class: 'foot' }, r.tie_out)));
  return rv;
}

/** The pipeline review's week on the report: four numbers, each opening its tab. Quiet if it can't be counted. */
async function thisWeek() {
  /** @type {any} */
  let r;
  try { r = await api('/api/review?view=all'); } catch { return null; }
  const s = r.stalled; const c = r.changes; const k = c.from_copy; const chk = r.check;
  const cnt = (/** @type {any} */ x) => x.count ?? x.length;
  const gap = chk.checks.filter((/** @type {any} */ x) => x.of > 0 && !x.key.startsWith('lost_')).sort((/** @type {any} */ a, /** @type {any} */ b) => b.share - a.share)[0];
  const tile = (/** @type {string} */ tab, /** @type {string} */ label, /** @type {string} */ big, /** @type {string} */ small) => h('a', { class: 'plate tile sheen', href: `#review?tab=${tab}` }, h('span', { class: 'ml' }, label), h('div', { class: 'num t' }, big), h('span', { class: 'small' }, small));
  return h('div', { class: 'thisweek' },
    h('div', { class: 'hr' }, h('i'), h('s')),
    h('span', { class: 'ml' }, 'This week'),
    h('h3', { class: 'h' }, 'Your pipeline review'),
    h('div', { class: 'tiles' },
      tile('stalled', 'Stalled', units(s.value, r.currency), `${pl(s.count, 'deal', 'deals')} of ${s.open.count} open`),
      tile('changes', 'Last 7 days', `${cnt(c.won)} won`, `${cnt(c.new_deals)} new · ${cnt(c.lost)} lost`),
      k ? tile('changes', 'Close dates slipped', String(k.slipped_total ?? k.slipped.length), `since ${niceDay(k.baseline)}`) : tile('changes', 'Close dates passed', String(cnt(c.close_date_passed)), 'open deals'),
      gap ? tile('check', 'CRM check', pct(gap.share), `of open deals: ${(CHECK_NAMES[gap.key] ?? gap.key).toLowerCase()}`) : tile('check', 'CRM check', '0', 'gaps')),
    h('div', { class: 'btns' }, h('a', { class: 'fbtn ghost sm sheen', href: '#review' }, 'Open the pipeline review'), h('a', { class: 'fbtn ghost sm sheen', href: '#review?tab=board' }, 'Board numbers')));
}

/** @param {URLSearchParams} q */
async function leaks(q) {
  await loadState();
  if (state.scan_id == null) return h('div', { class: 'empty' }, h('h2', { class: 'h' }, 'No scan yet.'), h('a', { class: 'fbtn sheen', href: '#welcome' }, 'Start'));
  const params = new URLSearchParams();
  for (const k of ['rule', 'bucket', 'owner']) if (q.get(k)) params.set(k, /** @type {string} */ (q.get(k)));
  if (q.get('top')) params.set('limit', '10');
  const data = await api(`/api/leaks?${params}`);
  const s = data.summary;
  const det = h('aside', { class: 'plate det' }, h('p', { class: 'small' }, 'Pick a deal to see why it is on the list.'));
  const go = (/** @type {Record<string, string>} */ change) => {
    const n = new URLSearchParams(q);
    n.delete('top');
    for (const [k, v] of Object.entries(change)) v ? n.set(k, v) : n.delete(k);
    location.hash = `#leaks${n.toString() ? `?${n}` : ''}`;
  };
  const fbtn = (/** @type {string} */ label, /** @type {boolean} */ on, /** @type {() => void} */ fn, /** @type {any} */ pre) => h('button', { type: 'button', class: on ? 'on' : '', 'aria-pressed': String(on), onclick: fn }, pre, label);
  const repSel = h('select', { class: 'sel', 'aria-label': 'Rep', onchange: (/** @type {any} */ e) => go({ owner: e.target.value }) }, h('option', { value: '' }, 'All reps'), data.reps.map((/** @type {any} */ r) => h('option', { value: String(r.id) }, r.name)));
  /** @type {HTMLSelectElement} */ (repSel).value = q.get('owner') ?? '';
  const list = h('div', { class: 'list' });
  /** @type {HTMLElement | null} */
  let onRow = null;
  for (const bucket of ['leaking', 'idle', 'flagged', 'untracked']) {
    const rows = data.rows.filter((/** @type {any} */ r) => r.bucket === bucket);
    if (!rows.length) continue;
    list.append(h('div', { class: 'lgh' }, mark(bucket), h('b', {}, { leaking: 'Leaking now', idle: 'Stalled', flagged: 'Flagged, not counted', untracked: 'Untracked' }[bucket]), h('span', { class: 'ml' }, `${rows.length}`)));
    for (const r of rows) {
      const row = h('div', { class: `row${r.value_pence ? '' : ' flag'}`, tabindex: '0', role: 'button', onclick: () => open(), onkeydown: (/** @type {KeyboardEvent} */ e) => { if (e.key === 'Enter') open(); } },
        h('span', { class: 'm' }, mark(r.bucket)),
        h('div', { class: 'd' }, h('b', {}, ut(r.deal)), h('span', {}, [ut(r.org), ut(r.rep), r.age].filter(Boolean).join(' · '))),
        h('span', { class: 'v' }, r.money),
        conf(r.confidence),
        h('div', { class: 'r' }, h('span', { class: 'rc' }, r.rule_id), h('span', {}, r.listed ?? r.reason),
          h('span', { class: 'act' }, r.crm_url
            ? h('a', { class: 'out', href: r.crm_url, target: '_blank', rel: 'noopener noreferrer', onclick: (/** @type {Event} */ e) => e.stopPropagation() }, `Open in ${s.crm} ↗`)
            : h('span', { class: 'out', title: state.demo ? 'The demo company is not in Pipedrive' : 'No link for this deal' }, `Open in ${s.crm}`))));
      const open = async () => {
        onRow?.classList.remove('on');
        row.classList.add('on');
        onRow = row;
        det.replaceChildren(...(await dealDetail(r.deal_id)));
      };
      list.append(row);
    }
  }
  if (!data.rows.length) list.append(h('p', { class: 'small', style: { padding: '16px' } }, 'Nothing here with these filters.'));
  return h('div', { class: 'll' },
    h('div', { class: 'llhd' },
      h('div', {}, h('div', { class: 'num b' }, money(s.headline.total_pence, s.currency)), split(s.headline.leaking_pence, s.headline.idle_pence, '7px'),
        h('div', { class: 'ml', style: { marginTop: '8px' } }, `${s.headline.counted_findings} leaks · about ${money(s.headline.expected_pence, s.currency)} if ${Math.round(s.win_back_rates.idle * 1000) / 10}% of stalled and ${Math.round(s.win_back_rates.leaking * 1000) / 10}% of leaking is recoverable (assumption)${q.get('top') ? ' · top 10' : ''}`),
        data.per_rep.length > 1 && h('div', { class: 'small' }, `By rep: ${data.per_rep.slice(0, 6).map((/** @type {any} */ p) => `${p.rep ? ut(p.rep) : 'No owner'} ${p.money} (${p.count})`).join(' · ')}`),
        h('p', { class: 'small' }, 'These are the deals worth chasing now. For every open deal by owner, what changed and the board numbers, ', h('a', { href: '#review' }, 'open the pipeline review'), '.'),
        h('p', { class: 'small disc' }, data.disclaimer)),
      h('div', { class: 'filt' },
        fbtn('All', !q.get('rule') && !q.get('bucket'), () => go({ rule: '', bucket: '' })),
        fbtn('Leaking', q.get('bucket') === 'leaking', () => go({ bucket: 'leaking', rule: '' }), mark('leaking')),
        fbtn('Stalled', q.get('bucket') === 'idle', () => go({ bucket: 'idle', rule: '' }), mark('idle')),
        s.per_rule.map((/** @type {any} */ pr) => fbtn(pr.name, q.get('rule') === pr.rule_id, () => go({ rule: pr.rule_id, bucket: '' }), h('span', { class: 'rc' }, pr.rule_id))),
        repSel)),
    list, det);
}

/** @param {number} dealId */
async function dealDetail(dealId) {
  const d = await api(`/api/deal/${dealId}`);
  const f = d.findings[0];
  const out = [
    h('div', { class: 't' }, h('div', {}, h('h3', { class: 'h' }, ut(d.deal.title)), h('div', { class: 'meta' }, [ut(d.org?.name), ut(d.person?.name), ut(d.deal.owner), ut(d.deal.stage)].filter(Boolean).join(' · '))), f && h('span', { class: 'num' }, f.money)),
  ];
  if (f) {
    out.push(h('p', { class: 'why' }, f.why), h('div', { class: 'meta' }, h('span', { class: 'rc' }, f.rule_id), f.rule_name, conf(f.confidence), f.label));
    if (f.quote) out.push(h('div', { class: 'ev' }, h('span', { class: 'ml' }, 'Evidence'), h('blockquote', { class: 'q' }, ut(f.quote), h('small', {}, `From the ${f.quote.source.type} · id ${f.quote.source.id}`))));
    if (f.feature) out.push(h('p', { class: 'small' }, `Matched to ${ut(f.feature.name)}, shipped ${f.feature.shipped_on}.`));
  }
  out.push(h('div', { class: 'ev' }, h('span', { class: 'ml' }, 'Timeline'),
    h('ul', { class: 'tl' }, d.timeline.map((/** @type {any} */ t) => h('li', {}, h('span', { 'aria-hidden': 'true' }, '·'), h('span', { class: 'ml' }, t.on.slice(0, 10)), h('span', {}, `${t.kind}: ${ut(t.text)}`))))));
  if (d.crm_url) out.push(h('a', { class: 'out', href: d.crm_url, target: '_blank', rel: 'noopener noreferrer' }, `Open in ${d.crm} ↗`));
  if (f && !f.dismissed_reason && state?.writes && !state.demo && ['Q1', 'L1', 'L2', 'L3'].includes(f.rule_id)) {
    const fm = h('span', { class: 'small', role: 'status' });
    out.push(h('div', { class: 'btns' }, h('button', { class: 'fbtn ghost sm', type: 'button', onclick: async () => {
      try {
        await api('/api/queue/propose', { finding_id: f.finding_id });
        location.hash = '#queue';
      } catch (e) { fm.textContent = /** @type {any} */ (e).data?.message ?? (/** @type {any} */ (e).data?.error === 'already_queued' ? 'This deal already has a follow-up waiting.' : 'Not added.'); }
    } }, 'Add task'), fm));
  }
  if (f && !f.dismissed_reason) {
    const nr = h('div', { class: 'nr' }, h('span', { class: 'ml' }, 'Not right?'),
      [['outside_crm', 'Handled outside the CRM'], ['bad_data', 'Bad data'], ['not_real', 'Not a real deal']].map(([k, label]) => h('button', { class: 'txt', type: 'button', onclick: async () => {
        await api(`/api/findings/${f.finding_id}/dismiss`, { reason: k });
        route();
      } }, label)));
    out.push(nr);
  }
  return out;
}

// ---------- get help ----------

/** Get help (Spec: Get help). One fixed link from the server, opened in the founder's own browser.
 * No query string, no scan code, no prefilled text, no copy button: only what they type reaches Michael. */
async function getHelp() {
  const g = await api('/api/help');
  return h('div', { class: 'empty' },
    h('span', { class: 'ml' }, g.label),
    h('h2', { class: 'h' }, g.headline),
    h('p', { class: 'lead' }, g.lead),
    h('div', { class: 'btns' }, h('a', { class: 'fbtn sheen', href: g.url, target: '_blank', rel: 'noopener noreferrer' }, g.button)),
    h('p', { class: 'small' }, g.small, ' ', g.after));
}

// ---------- approval queue (v2, only when writes are on) ----------

/** The task note as plain text: our note HTML is only <p> and <br>. Shown as text, never parsed. @param {string} html */
const noteText = (html) => String(html).replace(/<br\s*\/?>/g, '\n').replace(/<\/p>\s*<p>/g, '\n\n').replace(/<[^>]*>/g, '')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

async function queueScreen() {
  const data = await api('/api/queue');
  const msg = h('p', { class: 'small', role: 'status' });
  const say = (/** @type {any} */ e) => { msg.textContent = e?.data?.message ?? 'Something went wrong. Nothing was sent.'; };
  const act = async (/** @type {string} */ path, /** @type {any} */ body) => {
    try { return await api(path, body); } catch (e) { say(e); return null; }
  };
  const item = (/** @type {any} */ a) => {
    const box = h('div', { class: 'qi' });
    const head = h('div', { class: 't' },
      h('div', {}, h('b', {}, ut(a.deal)), h('div', { class: 'meta' }, h('span', { class: 'rc' }, a.rule_id), h('span', {}, ut(a.rep)))),
      h('span', { class: 'num' }, a.money));
    box.append(head, h('p', { class: 'why' }, ut(a.why_now)));
    if (a.flags.length) box.append(h('ul', { class: 'no' }, a.flags.map((/** @type {string} */ f) => h('li', {}, f))));
    if (a.warnings?.length) box.append(h('ul', { class: 'warn' }, a.warnings.map((/** @type {string} */ w) => h('li', {}, w))));
    if (a.reason) box.append(h('p', { class: 'small' }, a.reason));
    if (a.state === 'blocked' && String(a.reason ?? '').includes('sole trader')) {
      box.append(h('button', { class: 'fbtn ghost sm', type: 'button', onclick: async () => { if (await act(`/api/queue/${a.id}/company`, { confirm: true })) route(); } }, 'This is a company, or we offered an opt-out when we got their details.'));
    }
    if (a.preview && ['ready', 'blocked'].includes(a.state)) {
      box.append(h('details', {}, h('summary', { class: 'ml' }, 'What goes to Pipedrive'),
        h('pre', {}, `${a.preview.request.subject}\n\n${noteText(a.preview.request.note)}`)));
    }
    const btns = h('div', { class: 'btns' });
    if (a.state === 'ready') {
      box.append(h('p', { class: 'confirm' }, a.confirm));
      btns.append(h('button', { class: 'fbtn sheen', type: 'button', disabled: data.paused || !data.can_send, onclick: async (/** @type {any} */ e) => {
        e.target.disabled = true;
        if (await act(`/api/queue/${a.id}/approve`, { nonce: a.preview.nonce, hash: a.preview.hash })) route();
      } }, 'Add task'));
    }
    if (['proposed', 'blocked', 'stale', 'failed', 'approved'].includes(a.state)) btns.append(h('button', { class: 'fbtn ghost sm', type: 'button', onclick: async () => { if (await act(`/api/queue/${a.id}/refresh`, {})) route(); } }, ['failed', 'approved'].includes(a.state) ? 'Check again' : 'Rebuild preview'));
    if (['proposed', 'blocked', 'ready', 'stale', 'failed'].includes(a.state)) btns.append(h('button', { class: 'txt', type: 'button', onclick: async () => { if (await act(`/api/queue/${a.id}/reject`, {})) route(); } }, 'Not now'));
    if (a.state === 'done') {
      const undo = async (/** @type {boolean} */ confirm) => {
        const r = await act(`/api/queue/${a.id}/undo`, { confirm });
        if (r?.needs_confirm) {
          btns.replaceChildren(h('span', { class: 'small' }, r.needs_confirm), h('button', { class: 'fbtn ghost sm', type: 'button', onclick: () => undo(true) }, 'Remove anyway'));
          return;
        }
        if (r) route();
      };
      btns.append(h('button', { class: 'txt', type: 'button', onclick: () => undo(false) }, 'Undo'));
    }
    box.append(btns);
    return box;
  };
  return h('div', { class: 'empty q' },
    h('span', { class: 'ml' }, 'Follow-ups'),
    h('h2', { class: 'h' }, data.header),
    data.can_send ? null : h('p', { class: 'small' }, 'Connect Pipedrive to send.'),
    h('div', { class: 'btns' },
      h('button', { class: 'fbtn ghost sm', type: 'button', onclick: async () => { await act('/api/queue/plan10', {}); route(); } }, 'Plan follow-ups for the top 10'),
      h('button', { class: 'txt', type: 'button', onclick: async () => { await act('/api/queue/pause', { on: !data.paused }); route(); } }, data.paused ? 'Turn writes back on' : 'Pause all writes')),
    msg,
    h('div', { class: 'ql' }, data.waiting.map(item)),
    data.done.length ? h('div', {}, h('span', { class: 'ml' }, 'Done this week'), h('div', { class: 'ql' }, data.done.map(item)),
      h('button', { class: 'txt', type: 'button', onclick: async () => { await navigator.clipboard.writeText(data.reps_note); msg.textContent = 'Copied.'; } }, 'Copy a note for your reps')) : null);
}

async function del() {
  const msg = h('p', { class: 'small' });
  let saved = false;
  return h('div', { class: 'empty' },
    h('h2', { class: 'h' }, 'Delete all data'),
    h('p', { class: 'lead' }, `This removes everything Salvage keeps in your data folder. ${state.crm} is not touched.`),
    h('p', { class: 'small' }, 'If Salvage added tasks in Pipedrive, save the ledger first. It lists each one with a link, and undo stops working after this.'),
    h('div', { class: 'btns' },
      h('a', { class: 'fbtn ghost sm', href: '/api/ledger.csv', download: 'salvage-ledger.csv', onclick: () => { saved = true; } }, 'Save the ledger (CSV)'),
      h('button', { class: 'fbtn ghost', type: 'button', onclick: async () => {
        try {
          const r = await api('/api/delete', { confirm: 'delete', ledger_saved: saved });
          msg.textContent = `Deleted. What's left: ${r.left}`;
        } catch (e) {
          msg.textContent = e.data?.message ?? e.message;
        }
      } }, 'Delete everything'), h('a', { class: 'txt', href: '#reveal' }, 'Cancel')),
    msg);
}

// ---------- pipeline review ----------

/** Whole units (the review's values are not pence), the same as moneyUnits in server/money/format.js. */
const units = (/** @type {number} */ v, /** @type {string} */ currency) => money(Math.round(v * 100), currency);
const dayFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const niceDay = (/** @type {string | null} */ d) => (d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? dayFmt.format(new Date(`${d}T12:00:00Z`)) : '');
const pl = (/** @type {number} */ n, /** @type {string} */ one, /** @type {string} */ many) => `${n} ${n === 1 ? one : many}`;
const pct = (/** @type {number} */ x) => `${Math.round(x * 100)}%`;
const REVIEW_TABS = [['stalled', 'Stalled'], ['changes', 'What changed'], ['check', 'CRM check'], ['lost', 'Lost reasons'], ['board', 'Board numbers']];
const CHECK_NAMES = /** @type {Record<string, string>} */ ({
  no_close_date: 'No close date', close_date_passed: 'Close date passed', no_value: 'No value', no_owner: 'No owner',
  no_activity: 'Nothing logged lately', no_next_step: 'No upcoming next step booked', lost_reason_blank: 'Lost with no reason', lost_reason_vague: 'Lost with a vague reason',
});
/** Why a deal is on the stalled list, in words. @param {any} x @param {any} stage */
function whyWords(x, stage) {
  const n = x.numbers;
  if (x.rule === 'close_date_passed') return `Close date passed ${pl(n.days_overdue, 'day', 'days')} ago (${niceDay(n.close_date)})`;
  if (x.rule === 'no_activity') return n.last_touch ? `Nothing logged for ${n.days} days` : `Nothing logged since it was created ${n.days} days ago`;
  if (x.rule === 'long_in_stage') return `In ${stage ? ut(stage) : 'its stage'} for ${n.days} days (limit ${n.limit})`;
  if (x.rule === 'no_next_step') return 'No upcoming next step booked';
  return x.rule;
}
/** A deal name that opens the deal in the CRM when there's a link. @param {any} d @param {string} crm */
const dealLink = (d, crm) => (d.crm_url
  ? h('a', { class: 'dl', href: d.crm_url, target: '_blank', rel: 'noopener noreferrer', title: `Open in ${crm}` }, ut(d.title) || `Deal ${d.deal_id}`, h('span', { 'aria-hidden': 'true' }, ' ↗'))
  : h('span', { class: 'dl' }, ut(d.title) || `Deal ${d.deal_id}`));
/** The deals behind a number, folded away until asked for. @param {any[]} deals @param {number} count @param {any} r */
const behind = (deals, count, r) => (deals.length
  ? h('details', { class: 'bh' }, h('summary', {}, `The ${pl(count, 'deal', 'deals')} behind this`),
    h('ul', {}, deals.map((d) => h('li', {}, dealLink(d, r.crm), h('span', { class: 'small' }, [ut(d.owner), ut(d.stage)].filter(Boolean).join(' · ')), d.value != null && h('span', { class: 'num' }, units(d.value, d.counted ? r.currency : d.currency))))),
    count > deals.length && h('p', { class: 'small' }, `And ${count - deals.length} more.`))
  : null);

/**
 * A review row that opens the same deal panel as the leak list, under the row so it works on a
 * phone too. Deals the leak list also holds carry its rule chip, which links across.
 * @param {any} x @param {any} r @param {any} why
 */
function reviewRow(x, r, why) {
  const panelId = `rv-deal-${x.deal_id}-${Math.random().toString(36).slice(2, 8)}`;
  const det = h('div', { class: 'plate det inl hidden', id: panelId });
  const rules = /** @type {string[]} */ (r.on_leak_list?.[x.deal_id] ?? []);
  const toggle = async () => {
    const opening = det.classList.contains('hidden');
    row.classList.toggle('on', opening);
    name.setAttribute('aria-expanded', String(opening));
    if (opening && !det.childElementCount) det.replaceChildren(...(await dealDetail(x.deal_id)));
    det.classList.toggle('hidden', !opening);
  };
  // The deal name is the button; the row is a larger target for a pointer only, so links stay links.
  const name = h('button', { type: 'button', class: 'dl', 'aria-expanded': 'false', 'aria-controls': panelId, onclick: (/** @type {Event} */ e) => { e.stopPropagation(); toggle(); } }, ut(x.title) || `Deal ${x.deal_id}`);
  const row = h('div', { class: 'rrow', onclick: toggle },
    h('div', { class: 'd' }, name, h('span', {}, [ut(x.owner) || 'No owner', ut(x.stage)].filter(Boolean).join(' · '))),
    h('span', { class: 'v num' }, x.value == null ? '' : units(x.value, x.counted ? r.currency : x.currency)),
    why,
    h('div', { class: 'act' },
      rules.map((rid) => h('a', { class: 'rc', href: `#leaks?rule=${rid}`, title: 'Also on the leak list', onclick: (/** @type {Event} */ e) => e.stopPropagation() }, rid)),
      rules.length ? h('span', { class: 'small' }, 'on the leak list') : null,
      x.crm_url
        ? h('a', { class: 'out', href: x.crm_url, target: '_blank', rel: 'noopener noreferrer', onclick: (/** @type {Event} */ e) => e.stopPropagation() }, `Open in ${r.crm} ↗`)
        : h('span', { class: 'out', title: state.demo ? 'The demo company is not in a real CRM' : 'No link for this deal' }, `Open in ${r.crm}`)));
  return h('div', { class: 'rgrp' }, row, det);
}

/** @param {URLSearchParams} q */
async function reviewScreen(q) {
  await loadState();
  if (state.scan_id == null) return h('div', { class: 'empty' }, h('h2', { class: 'h' }, 'No scan yet.'), h('a', { class: 'fbtn sheen', href: '#welcome' }, 'Start'));
  const tab = REVIEW_TABS.some(([k]) => k === q.get('tab')) ? /** @type {string} */ (q.get('tab')) : 'stalled';
  const ask = new URLSearchParams({ view: tab === 'board' ? 'board' : 'all' });
  for (const k of ['since_days', 'from', 'to', 'target', 'owner']) if (q.get(k)) ask.set(k, /** @type {string} */ (q.get(k)));
  /** @type {any} */
  let r;
  try {
    r = await api(`/api/review?${ask}`);
  } catch (e) {
    const err = /** @type {any} */ (e);
    if (err.status !== 400) throw e;
    return h('div', { class: 'empty' }, h('h2', { class: 'h' }, 'Salvage can’t answer that.'), h('p', { class: 'lead' }, (err.data?.errors ?? []).join('. ')), h('a', { class: 'fbtn sheen', href: '#review' }, 'Back to the review'));
  }
  const go = (/** @type {Record<string, string>} */ change) => {
    const n = new URLSearchParams(q);
    for (const [k, v] of Object.entries(change)) v ? n.set(k, v) : n.delete(k);
    location.hash = `#review?${n}`;
  };
  const tabs = h('nav', { class: 'filt', 'aria-label': 'Pipeline review' }, REVIEW_TABS.map(([k, label]) => h('button', { type: 'button', class: k === tab ? 'on' : '', 'aria-pressed': String(k === tab), onclick: () => go({ tab: k }) }, label)));
  const s = r.stalled;
  const head = h('div', { class: 'rvh' },
    h('span', { class: 'ml' }, `Pipeline review · ${niceDay(r.as_of)}`),
    s ? h('div', {}, h('div', { class: 'num b' }, units(s.value, r.currency)), h('p', { class: 'small' }, `of ${units(s.open.value, r.currency)} open pipeline looks stalled: ${pl(s.count, 'deal', 'deals')} of ${s.open.count}.`))
      : h('div', {}, h('h2', { class: 'h' }, 'Board numbers'), h('p', { class: 'small' }, `${niceDay(r.board.from)} to ${niceDay(r.board.to)}, counted from ${r.crm}. Not a forecast.`)),
    tabs);
  const body = tab === 'stalled' ? stalledPane(r, q, go) : tab === 'changes' ? changesPane(r, q, go) : tab === 'check' ? checkPane(r) : tab === 'lost' ? lostPane(r) : boardPane(r, q, go);
  return h('div', { class: 'rvw' }, head, body, h('p', { class: 'small disc' }, `Counted by Salvage from ${r.crm}, read only. Each number lists the deals behind it. Deal and owner names are as your CRM has them.`));
}

/** @param {any} r @param {URLSearchParams} q @param {(c: Record<string, string>) => void} go */
function stalledPane(r, q, go) {
  const s = r.stalled;
  // Salvage picks one owner's deals before it cuts the list, so the filter is asked of the server.
  const owner = q.get('owner');
  const rows = s.rows;
  const shown = s.rows_total ?? rows.length;
  const key = (/** @type {any} */ o) => (o.owner_id == null ? 'none' : String(o.owner_id));
  const chips = h('div', { class: 'filt' },
    h('button', { type: 'button', class: owner ? '' : 'on', 'aria-pressed': String(!owner), onclick: () => go({ owner: '' }) }, 'Everyone'),
    s.owners.map((/** @type {any} */ o) => h('button', { type: 'button', class: key(o) === owner ? 'on' : '', 'aria-pressed': String(key(o) === owner), onclick: () => go({ owner: key(o) }) },
      `${o.owner_id == null ? 'No owner' : ut(o.owner) || `User ${o.owner_id}`} · ${o.count} · ${o.value || !o.other_currency ? units(o.value, r.currency) : 'in another currency'}`)));
  const list = h('div', { class: 'list' },
    rows.length ? rows.map((/** @type {any} */ x) => reviewRow(x, r, h('ul', { class: 'why' }, x.reasons.map((/** @type {any} */ w) => h('li', {}, whyWords(w, x.stage))))))
      : h('p', { class: 'small', style: { padding: '16px' } }, s.count ? 'Nothing stalled for this owner.' : 'Nothing looks stalled.'));
  return h('div', { class: 'rvb' }, s.owners.length > 1 && chips, list,
    shown > rows.length && h('p', { class: 'small' }, `Showing the ${rows.length} biggest of ${shown}.`),
    h('p', { class: 'small' }, `Stalled here means any of: nothing logged for ${s.rules.no_activity_days}+ days, a close date that has passed, or ${s.rules.stage_limit_days}+ days in one stage (${s.rules.stage_limit_from}).${s.rules.next_step_known ? ' A missing next step is noted on a listed deal, never lists one alone.' : ' Next steps aren’t checked: no open tasks came through from the CRM.'} The leak list is narrower: it counts the deals worth chasing now, and marks the ones below with its rule.`));
}

/** @param {any} r @param {URLSearchParams} q @param {(c: Record<string, string>) => void} go */
function changesPane(r, q, go) {
  const c = r.changes;
  /** How many, read from the full count when the list was cut. @param {any} o @param {string} k */
  const all = (o, k) => o[`${k}_total`] ?? o[k].length;
  const k = c.from_copy;
  const days = q.get('since_days') ?? '7';
  const pick = h('div', { class: 'filt' }, h('span', { class: 'ml' }, 'Since'), ['7', '14', '30'].map((d) => h('button', { type: 'button', class: d === days ? 'on' : '', 'aria-pressed': String(d === days), onclick: () => go({ since_days: d }) }, `${d} days`)), h('span', { class: 'small' }, niceDay(c.since)));
  const tile = (/** @type {string} */ label, /** @type {any} */ x, /** @type {number} */ n, /** @type {boolean} */ showValue = true) => h('div', { class: 'plate tile' }, h('span', { class: 'ml' }, label), h('div', { class: 'num t' }, String(n)), showValue && x.value != null && h('span', { class: 'small' }, units(x.value, r.currency)), behind(x.deals ?? x, n, r));
  const cnt = (/** @type {any} */ x) => x.count ?? x.length;
  const tiles = h('div', { class: 'tiles' },
    tile('New deals', c.new_deals, cnt(c.new_deals)), tile('Won', c.won, cnt(c.won)), tile('Lost', c.lost, cnt(c.lost)),
    k ? tile('Close dates slipped', k.slipped, all(k, 'slipped'), false) : tile('Changed stage', c.stage_changed, cnt(c.stage_changed)),
    tile('Close dates passed', c.close_date_passed, cnt(c.close_date_passed)));
  const slipped = k && k.slipped.length ? h('div', { class: 'list' },
    h('div', { class: 'lgh' }, h('b', {}, 'Close dates that slipped'), h('span', { class: 'ml' }, `vs Salvage’s copy from ${niceDay(k.baseline)}`)),
    k.slipped.map((/** @type {any} */ x) => reviewRow(x, r, h('ul', { class: 'why' }, h('li', {}, `${niceDay(x.from)} → ${niceDay(x.to)}, ${pl(x.days, 'day', 'days')} later`), x.slips > 1 && h('li', {}, `Slipped ${x.slips} times since Salvage started keeping copies`)))),
    all(k, 'slipped') > k.slipped.length && h('p', { class: 'small', style: { padding: '12px 16px' } }, `Showing the ${k.slipped.length} biggest of ${all(k, 'slipped')}.`)) : null;
  const more = k ? [
    k.pulled_in.length && `${pl(all(k, 'pulled_in'), 'close date', 'close dates')} pulled in`,
    k.stage_forward.length && `${pl(all(k, 'stage_forward'), 'deal', 'deals')} moved forward a stage`,
    k.stage_backward.length && `${pl(all(k, 'stage_backward'), 'deal', 'deals')} moved back a stage`,
    k.stage_moved?.length && `${pl(all(k, 'stage_moved'), 'deal', 'deals')} changed stage or pipeline`,
    k.value_up.deals.length && `${pl(all(k.value_up, 'deals'), 'value', 'values')} went up, ${units(k.value_up.change, r.currency)} in all`,
    k.value_down.deals.length && `${pl(all(k.value_down, 'deals'), 'value', 'values')} went down, ${units(-k.value_down.change, r.currency)} in all`,
    k.owner_changed.length && `${pl(all(k, 'owner_changed'), 'deal', 'deals')} changed owner`,
  ].filter(Boolean) : [];
  const note = k ? (k.has_close_dates === false ? h('p', { class: 'small' }, `Salvage’s copy from ${niceDay(k.baseline)} was taken before it kept close dates, so slipped close dates show from the next scan on.`) : null) : h('p', { class: 'small' }, c.first_copy && c.copies_from <= r.as_of ? `Slipped close dates show for a start day from ${niceDay(c.copies_from)} on: Salvage’s first copy of your deals is from ${niceDay(c.first_copy)}. Pick a shorter period, or check again after the next scan.` : 'Slipped close dates show from the next scan: Salvage keeps a copy of each deal every scan, so it can tell when a date moves.');
  return h('div', { class: 'rvb' }, pick, tiles, slipped, more.length ? h('ul', { class: 'cov' }, more.map((t) => h('li', {}, t))) : null, note);
}

/** @param {any} r */
function checkPane(r) {
  const k = r.check;
  const rows = k.checks.filter((/** @type {any} */ x) => x.of > 0);
  return h('div', { class: 'rvb' },
    h('p', { class: 'small' }, `How much of ${r.crm} can be trusted. Open deals: ${k.open}. Lost in the last 12 months: ${k.lost_last_12_months}.`),
    h('div', { class: 'list' }, rows.map((/** @type {any} */ x) => {
      const bar = h('i');
      bar.style.width = `${Math.round(x.share * 100)}%`;
      return h('div', { class: 'crow' },
        h('div', { class: 'd' }, h('b', {}, CHECK_NAMES[x.key] ?? x.key), h('span', { class: 'small' }, `${x.count} of ${x.of}${x.key === 'no_activity' ? `, ${k.no_activity_days}+ days` : ''}${x.count && !x.key.startsWith('lost_') && x.key !== 'no_value' ? ` · ${x.value ? units(x.value, r.currency) : x.other_currency ? 'in another currency' : 'no value'}` : ''}`)),
        h('span', { class: 'v num' }, pct(x.share)),
        h('div', { class: 'bar2' }, bar),
        behind(x.deals, x.count, r));
    })),
    k.owners.some((/** @type {any} */ o) => Object.keys(o.gaps).length) && h('div', { class: 'list' },
      h('div', { class: 'lgh' }, h('b', {}, 'Gaps by owner'), h('span', { class: 'ml' }, 'open deals')),
      k.owners.filter((/** @type {any} */ o) => Object.keys(o.gaps).length).map((/** @type {any} */ o) => h('div', { class: 'crow' },
        h('div', { class: 'd' }, h('b', {}, o.owner ? ut(o.owner) : 'No owner'), h('span', { class: 'small' }, Object.entries(o.gaps).map(([g, n]) => `${(CHECK_NAMES[g] ?? g).toLowerCase()} ${n}`).join(' · '))),
        h('span', { class: 'v num' }, `${o.open} open`)))),
    !k.next_step_known && h('p', { class: 'small' }, 'Next steps aren’t checked: no open tasks came through from the CRM.'));
}

/** @param {any} r */
function lostPane(r) {
  const l = r.lost;
  const top = Math.max(1, ...l.rows.map((/** @type {any} */ x) => x.value));
  return h('div', { class: 'rvb' },
    h('p', { class: 'small' }, `${pl(l.count, 'deal', 'deals')} lost in the last ${l.months} months, ${units(l.value, r.currency)}, by reason.`),
    h('div', { class: 'list' }, l.rows.map((/** @type {any} */ x) => {
      const bar = h('i');
      bar.style.width = `${Math.round((x.value / top) * 100)}%`;
      return h('div', { class: 'crow' },
        h('div', { class: 'd' }, h('b', {}, x.blank ? 'No reason given' : ut(x.reason), x.vague && h('span', { class: 'rc' }, 'vague')), h('span', { class: 'small' }, `${pl(x.count, 'deal', 'deals')}${x.median_months_ago == null ? '' : x.median_months_ago === 0 ? ' · lost this month' : ` · typically ${pl(x.median_months_ago, 'month', 'months')} ago`}`)),
        h('span', { class: 'v num' }, units(x.value, r.currency)),
        h('div', { class: 'bar2' }, bar),
        behind(x.deals, x.count, r));
    })),
    h('p', { class: 'small' }, 'To try one again, open a new deal. Reopening the old one takes its lost reason out of your reports.'));
}

/** @param {any} r @param {URLSearchParams} q @param {(c: Record<string, string>) => void} go */
function boardPane(r, q, go) {
  const b = r.board;
  const show = (/** @type {any} */ x) => (x.value == null ? 'n/a' : ['win_rate', 'win_rate_by_value'].includes(x.key) ? pct(x.value) : x.key === 'sales_cycle' ? `${x.value} days` : x.key === 'coverage' ? `${x.value}x` : units(x.value, r.currency));
  const target = /** @type {HTMLInputElement} */ (h('input', { class: 'sel', type: 'number', min: '1', step: 'any', inputmode: 'decimal', placeholder: 'Target, next 90 days', 'aria-label': 'Target for the next 90 days', value: q.get('target') ?? '' }));
  const csv = new URLSearchParams({ from: b.from, to: b.to });
  if (q.get('target')) csv.set('target', /** @type {string} */ (q.get('target')));
  const periods = [['30', 'Last 30 days'], ['90', 'Last 90 days'], ['180', 'Last 180 days']];
  const cur = q.get('days') ?? '90';
  const asOf = r.as_of;
  const back = (/** @type {number} */ n) => { const d = new Date(`${asOf}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - (n - 1)); return d.toISOString().slice(0, 10); };
  return h('div', { class: 'rvb' },
    h('div', { class: 'filt' }, periods.map(([d, label]) => h('button', { type: 'button', class: d === cur ? 'on' : '', 'aria-pressed': String(d === cur), onclick: () => go({ days: d, from: back(Number(d)), to: asOf }) }, label)),
      h('form', { class: 'tgt', onsubmit: (/** @type {Event} */ e) => { e.preventDefault(); go({ target: target.value && Number(target.value) > 0 ? String(Number(target.value)) : '' }); } }, target, h('button', { type: 'submit', class: 'fbtn ghost sm sheen' }, 'Set'))),
    h('div', { class: 'tiles' }, b.metrics.map((/** @type {any} */ x) => h('div', { class: 'plate tile' },
      h('span', { class: 'ml' }, x.label), h('div', { class: 'num t' }, show(x)), h('span', { class: 'small' }, x.definition),
      behind(x.deals, x.deals.length ? x.count : 0, r)))),
    !b.metrics.some((/** @type {any} */ x) => x.key === 'coverage') && h('p', { class: 'small' }, 'Add a target to see coverage. Salvage never guesses one.'),
    b.win_rate_by_owner.length > 1 && h('ul', { class: 'cov' }, b.win_rate_by_owner.map((/** @type {any} */ o) => h('li', {}, `${o.owner ? ut(o.owner) : 'No owner'}: ${pct(o.rate)} won (${o.won} of ${o.won + o.lost})`))),
    h('div', { class: 'cta' }, h('a', { class: 'fbtn sheen', href: `/api/review.csv?${csv}`, download: '' }, 'Download the deals as CSV')));
}

async function clientsScreen() {
  if (!state.clients) return h('div', { class: 'empty' }, h('h2', { class: 'h' }, 'One view of every client.'), h('p', { class: 'lead' }, 'Keep one folder per client inside one parent folder, use each as that client’s Salvage data folder, and set SALVAGE_CLIENTS_DIR to the parent folder in Claude Desktop’s Salvage settings.'));
  const o = await api('/api/clients');
  const STATE = /** @type {Record<string, string>} */ ({ no_scan: 'No scan yet', needs_update: 'Open Salvage on this folder once to update it', unreadable: 'Couldn’t read this folder' });
  return h('div', { class: 'rvw' },
    h('div', { class: 'rvh' }, h('span', { class: 'ml' }, `Clients · ${o.clients.length}`), h('h2', { class: 'h' }, 'Every client, one row each.'),
      h('p', { class: 'small' }, 'Biggest share of stalled pipeline first. Each in its own currency: nothing is added across clients.')),
    o.clients.length ? h('div', { class: 'list' }, o.clients.map((/** @type {any} */ c) => c.state !== 'ok'
      ? h('div', { class: 'crow' }, h('div', { class: 'd' }, h('b', {}, c.client), h('span', { class: 'small' }, STATE[c.state] ?? c.state)))
      : h('div', { class: 'crow' },
        h('div', { class: 'd' }, h('b', {}, c.client, c.demo && h('span', { class: 'rc' }, 'demo, made up')), h('span', { class: 'small' }, `${c.crm} · ${pl(c.stalled.count, 'deal', 'deals')} stalled of ${c.open.count} open · scanned ${niceDay(c.as_of)}${c.days_since_scan > 7 ? `, ${c.days_since_scan} days ago` : ''}`)),
        h('span', { class: 'v num' }, units(c.stalled.value, c.currency)),
        (() => { const bar = h('i'); bar.style.width = `${Math.round(c.stalled.share * 100)}%`; return h('div', { class: 'bar2' }, bar); })(),
        h('ul', { class: 'why' },
          h('li', {}, `${pct(c.stalled.share)} of ${units(c.open.value, c.currency)} stalled`),
          h('li', {}, `Last 7 days: ${[`${c.week.new_deals} new`, `${c.week.won} won`, `${c.week.lost} lost`, c.week.slipped == null ? null : `${c.week.slipped} slipped`].filter(Boolean).join(', ')}`),
          h('li', {}, `No close date ${pct(c.check.no_close_date)}`),
          c.check.no_next_step != null && h('li', {}, `No next step ${pct(c.check.no_next_step)}`)))))
      : h('p', { class: 'small' }, 'No client folders with Salvage data yet.'),
    o.more > 0 && h('p', { class: 'small' }, `And ${o.more} more folders: Salvage reads the first 50.`),
    h('p', { class: 'small disc' }, 'Each row is that client’s last scan, read only. For one client’s detail, open Salvage on that client’s folder.'));
}

// ---------- router ----------

async function route() {
  const [name, qs] = (location.hash.slice(1) || '').split('?');
  const q = new URLSearchParams(qs ?? '');
  try {
    await loadState();
    const screen = name || (state.has_real_scan ? 'reveal' : 'welcome');
    // One row of sections once there is a scan, so the report, the leak list and the review read as one tool.
    const nav = document.getElementById('nav');
    nav?.classList.toggle('hidden', state.scan_id == null || !['reveal', 'leaks', 'help', 'queue', 'review', 'clients'].includes(screen));
    for (const a of nav?.querySelectorAll('a') ?? []) {
      if (/** @type {HTMLElement} */ (a).dataset.k === screen) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    }
    const view = screen === 'setup' ? await setup() : screen === 'reveal' ? await reveal() : screen === 'leaks' ? await leaks(q) : screen === 'review' ? await reviewScreen(q) : screen === 'clients' ? await clientsScreen()
      : screen === 'help' ? await getHelp() : screen === 'delete' ? await del() : screen === 'queue' && state.writes ? await queueScreen() : await welcome();
    main.replaceChildren(view);
  } catch (e) {
    const err = /** @type {any} */ (e);
    main.replaceChildren(h('div', { class: 'empty' },
      h('h2', { class: 'h' }, err.status === 401 ? 'This link has expired.' : 'Something went wrong.'),
      h('p', { class: 'lead' }, err.status === 401 ? 'Ask Claude to open your Salvage dashboard again.' : 'Try again. Nothing was lost.')));
  }
}
window.addEventListener('hashchange', route);
route();
