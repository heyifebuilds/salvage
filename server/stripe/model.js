// The local Stripe copy (v2, step 4). Code reads Stripe's own objects, normalises them into these
// shapes, then the billing rules (B1, B2, B3, C1) read only these. Claude never sees a Stripe call.
// Times are ISO 8601 UTC. Amounts are major units (pounds), already divided for the currency.

/**
 * @typedef {object} StripeCustomer
 * @property {string} id
 * @property {string | null} email lower case, trimmed
 * @property {string | null} name
 * @property {string | null} domain work email domain; null for a free email domain
 * @property {Record<string, string>} metadata
 * @property {boolean} livemode
 *
 * @typedef {object} StripeSubscription
 * @property {string} id
 * @property {string} customer_id
 * @property {string} status active, trialing, past_due, unpaid, canceled, incomplete, incomplete_expired, paused
 * @property {number} monthly_amount sum of each item's price scaled to a month
 * @property {string} currency
 * @property {string} created
 * @property {string | null} trial_end
 * @property {string | null} canceled_at
 * @property {string | null} ended_at
 * @property {string | null} cancel_reason cancellation_details.reason
 * @property {string | null} cancel_feedback cancellation_details.feedback
 * @property {boolean} livemode
 *
 * @typedef {object} StripeInvoice
 * @property {string} id
 * @property {string} customer_id
 * @property {string | null} subscription_id
 * @property {string} status draft, open, paid, void, uncollectible
 * @property {string} collection_method charge_automatically or send_invoice
 * @property {string | null} due_date
 * @property {string} currency
 * @property {number} amount_due
 * @property {number} amount_paid
 * @property {number} amount_remaining
 * @property {number} attempt_count
 * @property {string | null} paid_at
 * @property {string | null} finalized_at
 * @property {string | null} first_failed_at earliest failed payment attempt, when the invoice was read with its payments expanded
 * @property {string} created
 * @property {boolean} livemode
 *
 * @typedef {{ id: string, customer_id: string | null, status: string, created: string }} StripeDispute
 *
 * @typedef {{ customers: StripeCustomer[], subscriptions: StripeSubscription[], invoices: StripeInvoice[], disputes: StripeDispute[] }} Billing
 */

/** Defaults for the billing rules (Spec: Settings file, thresholds and billing). */
export const BILLING_DEFAULTS = {
  metadata_key: 'pipedrive_org_id',
  won_unpaid_grace_days: 14,
  won_max_days: 180,
  prepaid_window_days: 30,
  paid_ratio: 0.5,
  churn_min_months: 6,
  untracked_paid_days: 90,
  /** Deal field holding a billing start date, if they have one. */
  billing_start_field: /** @type {string | null} */ (null),
};

export {};
