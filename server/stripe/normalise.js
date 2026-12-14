// Stripe's own objects → the local shapes in model.js (Spec: Stripe sync flow, step 4).
// Amounts ÷ 100, or ÷ 1 for zero-decimal currencies. Monthly amount from each item's price,
// interval, interval_count and quantity.

/** Stripe's zero-decimal currencies (https://docs.stripe.com/currencies#zero-decimal). */
const ZERO_DECIMAL = new Set(['bif', 'clp', 'djf', 'gnf', 'jpy', 'kmf', 'krw', 'mga', 'pyg', 'rwf', 'ugx', 'vnd', 'vuv', 'xaf', 'xof', 'xpf']);

/** @param {number | null | undefined} minor @param {string} currency */
export const major = (minor, currency) => (minor == null ? 0 : ZERO_DECIMAL.has(String(currency).toLowerCase()) ? minor : minor / 100);
/** @param {number | null | undefined} t unix seconds */
const iso = (t) => (t == null ? null : new Date(t * 1000).toISOString().replace(/\.000Z$/, 'Z'));
/** A month is 1/12 of a year; a week 52/12 weeks; a day 365/12 days. */
const PER_MONTH = { day: 365 / 12, week: 52 / 12, month: 1, year: 1 / 12 };

/**
 * The first failed charge on an invoice, from its expanded payments (Spec: Stripe sync step 7,
 * expand[]=payments.data.payment.payment_intent): the earliest intent that carries a payment error.
 * @param {any} inv
 */
function firstFailed(inv) {
  const times = (inv.payments?.data ?? []).map((/** @type {any} */ p) => p?.payment?.payment_intent).filter((/** @type {any} */ pi) => pi && typeof pi === 'object' && pi.last_payment_error).map((/** @type {any} */ pi) => pi.created).filter((/** @type {any} */ t) => Number.isFinite(t));
  return times.length ? iso(Math.min(...times)) : null;
}

/** @param {string | null | undefined} email @param {string[]} freeDomains */
export function workDomain(email, freeDomains) {
  const m = /@([^@\s]+)$/.exec(String(email ?? '').trim().toLowerCase());
  if (!m) return null;
  return freeDomains.includes(m[1]) ? null : m[1];
}

/**
 * @param {{ customers?: any[], subscriptions?: any[], invoices?: any[], disputes?: any[], payment_intents?: any[] }} raw
 * @param {{ free_email_domains: string[] }} settings
 * @returns {import('./model.js').Billing}
 */
export function normaliseBilling(raw, settings) {
  const customers = (raw.customers ?? []).filter((c) => !c.deleted).map((c) => {
    const email = c.email ? String(c.email).trim().toLowerCase() : null;
    return { id: String(c.id), email, name: c.name ?? null, domain: workDomain(email, settings.free_email_domains), metadata: { ...(c.metadata ?? {}) }, livemode: Boolean(c.livemode) };
  });
  const subscriptions = (raw.subscriptions ?? []).map((s) => {
    const currency = String(s.currency ?? s.items?.data?.[0]?.price?.currency ?? 'gbp').toUpperCase();
    let monthly = 0;
    for (const it of s.items?.data ?? []) {
      const rec = it.price?.recurring;
      if (!rec) continue;
      const per = PER_MONTH[/** @type {keyof typeof PER_MONTH} */ (rec.interval)] ?? 0;
      // Tiered and metered prices have no unit amount: they count as 0 here, and show at £0 with no_value.
      const unit = it.price.unit_amount ?? (it.price.unit_amount_decimal != null ? Number(it.price.unit_amount_decimal) : null);
      monthly += (major(unit, currency) * (it.quantity ?? 1) * per) / (rec.interval_count || 1);
    }
    return {
      id: String(s.id), customer_id: String(s.customer), status: String(s.status), monthly_amount: Math.round(monthly * 100) / 100, currency,
      created: /** @type {string} */ (iso(s.created)), trial_end: iso(s.trial_end), canceled_at: iso(s.canceled_at), ended_at: iso(s.ended_at),
      cancel_reason: s.cancellation_details?.reason ?? null, cancel_feedback: s.cancellation_details?.feedback ?? null, livemode: Boolean(s.livemode),
    };
  });
  const invoices = (raw.invoices ?? []).map((i) => {
    const currency = String(i.currency ?? 'gbp').toUpperCase();
    return {
      id: String(i.id), customer_id: String(i.customer), subscription_id: i.subscription ?? i.parent?.subscription_details?.subscription ?? null,
      status: String(i.status), collection_method: String(i.collection_method ?? 'charge_automatically'), due_date: iso(i.due_date), currency,
      amount_due: major(i.amount_due, currency), amount_paid: major(i.amount_paid, currency), amount_remaining: major(i.amount_remaining, currency),
      attempt_count: Number(i.attempt_count ?? 0), paid_at: iso(i.status_transitions?.paid_at), finalized_at: iso(i.status_transitions?.finalized_at),
      first_failed_at: firstFailed(i),
      created: /** @type {string} */ (iso(i.created)), livemode: Boolean(i.livemode),
    };
  });
  // A dispute names a payment intent, not a customer: join through the intents we read.
  const intentCustomer = new Map((raw.payment_intents ?? []).map((p) => [String(p.id), p.customer ? String(p.customer) : null]));
  const disputes = (raw.disputes ?? []).map((d) => ({
    id: String(d.id), customer_id: d.customer ? String(d.customer) : intentCustomer.get(String(d.payment_intent)) ?? null, status: String(d.status), created: /** @type {string} */ (iso(d.created)),
  }));
  return { customers, subscriptions, invoices, disputes };
}
