// The neutral CRM model. Rules, money and Sift read only these shapes, never a CRM's own API
// fields. Each CRM is a connector that maps its records into them: Pipedrive in M1; Attio,
// HubSpot or Close later, with no change to the rules.
//
// Times are ISO 8601 UTC strings. Amounts are in the deal's own currency (major units).

/**
 * @typedef {object} Deal
 * @property {number} id
 * @property {string | null} [title] CRM text: untrusted
 * @property {number | null} org_id
 * @property {number | null} person_id
 * @property {number | null} owner_id
 * @property {number | null} stage_id
 * @property {'open' | 'won' | 'lost'} status
 * @property {number | null} value
 * @property {string | null} currency ISO 4217
 * @property {string | null} lost_reason free text as the CRM holds it
 * @property {string | null} lost_time
 * @property {string | null} won_time
 * @property {string | null} stage_change_time when it entered its current stage
 * @property {string | null} [expected_close_date] YYYY-MM-DD, the close date the rep set on an open deal
 * @property {string} add_time
 * @property {string | null} [last_incoming_mail_time] latest email from the buyer, if the CRM logs email
 * @property {string | null} [last_outgoing_mail_time] latest email from the rep
 * @property {number | null} [email_messages_count]
 * @property {boolean} [is_deleted]
 * @property {boolean} [is_archived]
 * @property {Record<string, unknown>} [custom_fields] the CRM's own custom fields, kept for mapped fields (v2 billing start date)
 *
 * @typedef {{ id: number, deal_id: number | null, person_id: number | null, org_id: number | null, subject: string | null, done: boolean, add_time: string, marked_as_done_time: string | null, due_date?: string | null, note?: string | null }} Activity
 * @typedef {{ id: number, deal_id: number | null, person_id: number | null, org_id: number | null, content: string | null, add_time: string }} Note content may be HTML
 * @typedef {{ id: number, org_id: number | null, emails: string[], label_ids: number[], marketing_status?: string | null, country?: string | null }} Person marketing_status 'unsubscribed' means do not contact
 * @typedef {{ id: number, name?: string | null, label_ids: number[], country?: string | null }} Org name is CRM text (v2: Stripe tier 4 matching)
 * @typedef {{ deals: Deal[], activities: Activity[], notes: Note[], people: Person[], orgs: Org[] }} Crm
 */

export {};
