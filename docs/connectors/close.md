# Close connector

Status: Not yet checked against a real account. Written 18 Dec 2026 from Close's public API reference as it stood that day. Code: `server/close/connector.js` (reads) and `server/close/map.js` (mapping). Tests: `test/close.test.js`, fixtures in `fixtures/close/`.

Salvage reads Close and never writes to it. Every call is a GET on a fixed allowlist; anything else is refused before it reaches the network.

## Auth

- An API key, made in Close under Settings, Developer, API Keys. Close lets a key be **Read only** ("View Close data, but not change it"). Setup asks for a read-only key.
- The key is the HTTP Basic username with a blank password: `Authorization: Basic base64(key + ":")`.
- A key belongs to one user in one organisation and sees what that user sees. A key whose user can only see some leads gets a 403 on the activity lists, and the sync stops with `forbidden`.
- Stored in the OS keychain, like the Pipedrive token. Never in files, SQLite, settings or logs.
- Base `https://api.close.com`, routes under `/api/v1/`. Paging is `_limit` (100) and `_skip`, until `has_more` is false.
- A 429 carries `Retry-After`; the shared client waits that long and tries again, up to three times.

## What we read

| Call | For |
| --- | --- |
| `GET /api/v1/me/` | The organisation id |
| `GET /api/v1/organization/{id}/` | Currency, and which users are former members |
| `GET /api/v1/user/` | Users (deal owners) |
| `GET /api/v1/status/opportunity/` | Opportunity statuses: the stages |
| `GET /api/v1/status/lead/` | Lead statuses: the company labels |
| `GET /api/v1/custom_field/opportunity/` | Fields that may hold the lost reason |
| `GET /api/v1/opportunity/` | Deals, oldest first |
| `GET /api/v1/lead/` | Companies |
| `GET /api/v1/contact/` | People |
| `GET /api/v1/activity/status_change/opportunity/` | When each deal reached its status |
| `GET /api/v1/activity/note/` | Notes |
| `GET /api/v1/activity/call/` | Calls |
| `GET /api/v1/activity/email/` | Email direction and dates only: the fields asked for leave out subject and body |
| `GET /api/v1/task/?_type=lead` | Tasks |

## How Close maps into Salvage

Close's words: an **opportunity** is a deal, a **lead** is the company, a **contact** is a person. An opportunity's status is its stage, and every status has a type: active, won or lost.

### Deals (opportunities)

- `id`: the opportunity id, mapped to a local whole number.
- `title`: the lead's name (`lead_name`). Close opportunities have no title of their own.
- `status`: `status_type` active is open, won is won, lost is lost.
- `stage_id`: the opportunity status (`status_id`). `pipeline_id`: `pipeline_id`.
- `value`: `value` divided by 100. Close keeps it in cents. The raw value is kept, whatever `value_period` says: a monthly deal of 500 stays 500. `annualized_value` is not used. `value_period` is kept in `raw_json`.
- `currency`: `value_currency`, else the organisation's `currency`.
- `owner_id`: `user_id`. `org_id`: `lead_id`. `person_id`: `contact_id`.
- `add_time`: `date_created`. `update_time`: `date_updated`.
- `lost_time` (lost deals): `date_lost`; else the latest status change into a lost status; else `date_updated`.
- `won_time` (won deals): `date_won`, a date, read as midnight UTC; else the latest status change into a won status; else `date_updated`. On an open deal `date_won` is only the expected close date, so it is ignored.
- `stage_change_time`: the latest status change activity into the deal's current status. With none, `date_updated`, which is later than the truth at worst, so the quiet-proposal rule says less, not more.
- `lost_reason`: see below.
- `last_incoming_mail_time`, `last_outgoing_mail_time`, `email_messages_count`: from emails linked to the deal (see the linking rule). Only emails Close marks `sent` or `inbox` count; drafts, scheduled and failed emails don't.
- `url` ("Open in Close"): the lead's page, `https://app.close.com/lead/{lead_id}/`. Opportunities have no page of their own.
- `is_archived`, `is_deleted`: always false. Close has no archive, and a deleted opportunity simply stops appearing, so the sync marks it deleted.

### The lost reason (the setup question)

Close has no standard lost-reason field. Teams either add an opportunity custom field or make several lost statuses ("Lost - Budget").

- Setup offers every opportunity custom field of type text or choices. Key `custom.<field id>`, title the field's name.
- Each lost deal keeps every one of those values, as text, in `raw_json.reason_values`, so a new pick applies at once without a new read.
- Its `default_reason` is the lost status's label with a leading "Lost" and separators taken off: "Lost - Budget" gives "Budget", plain "Lost" gives nothing.
- Until the founder picks, a field named like "Lost reason" is used if there is exactly one. A deal with nothing in the picked field falls back to its `default_reason`.

### Companies (leads) and people (contacts)

- Org: `id` the lead id, `name` its `display_name`, `country` the first address's `country` (ISO 3166 code).
- Org label: the lead's status. Every lead status becomes a label option, so setup can pick "Customer" (or whatever the team calls it) as the current-customer flag.
- Person: `id` the contact id, `name`, `org_id` its `lead_id`, `emails` from `emails[].email`.
- Do not contact: a contact with any email address marked `is_unsubscribed` gets `marketing_status: 'unsubscribed'`. There are no person labels, so the "do not contact" label list in setup is empty.

### Users

- From `/user/`, name from first and last name. Active unless listed in the organisation's `inactive_memberships`; former members found only there are added as inactive, since they still own old deals.

### Stages

- Every opportunity status, all pipelines, in Close's order within each pipeline (`order_nr` counts from 1 per pipeline). Won and lost statuses are stages too, as Close treats them.

### Activities and notes: the linking rule

Close links notes, calls, emails and tasks to the lead (and maybe a contact), never to an opportunity. Salvage links each one to a deal like this:

1. the lead's only opportunity, if it has exactly one;
2. else the lead's only open opportunity, if exactly one is open;
3. else no deal.

`org_id` is always the lead, and `person_id` the contact when there is one. A task whose `object_type` is `opportunity` links to that opportunity instead.

- Note: `content` is the plain text `note`, `add_time` its `date_created`.
- Call: a done activity at `activity_at`, subject "Call", note the call note.
- Task: `subject` the task text, `done` from `is_complete`, `due_date` from `date`, `add_time` from `date_created`. Close has no completion time, so a done task's `marked_as_done_time` is its `date_updated`.
- Email: not an activity. It only feeds the deal's email fields, so a rep's own email never counts as a reply.

## Not mapped

- Opportunity `confidence`, `expected_value`, `annualized_value`, `note`, attachments, and custom fields other than the reason candidates.
- Meetings, SMS, WhatsApp, custom activities, lead status changes, comments, and Close's own "stalled" flag.
- Inbox tasks other than lead tasks (incoming email, missed call and similar notifications).
- The unsubscribed-emails list (`/unsubscribe/email/`); the `is_unsubscribed` flag on each contact email is used instead.
- Lead custom fields, contact custom fields, contact titles, phones and addresses.
- Close's Advanced Filtering and Export APIs.

## Unverified

- Whether custom field values (`custom.cf_...` keys) come back on the opportunity list without asking for them in `_fields`. The reference shows them on the list example, and the connector asks for no `_fields` on opportunities so it gets them.
- `value` "in cents" for currencies with no minor unit (JPY) or three decimals (KWD). Divided by 100 everywhere.
- Whether the status change list returns every opportunity's changes with no filter, and how far back. Deals with none use `date_updated`.
- Whether imported opportunities carry a status change, or only their import time.
- Task completion time: `date_updated` stands in, and a later edit to a done task moves it.
- A call's status (no answer, busy) is ignored: every logged call counts as done.
- Whether `_fields` works on every list as documented, and whether the `_skip` ceiling (35,000 for some organisations) bites on large accounts.
- That `/me/` lists exactly one organisation for an API key. The first one is used.
- The `app.close.com/lead/{id}/` page link, taken from the lead's `html_url` in the reference examples.

## Sources

- https://developer.close.com/llms.txt
- https://developer.close.com/openapi.json (the OpenAPI 3.1 definition: Opportunity, Lead, Contact, EmailActivity, Task and Organization schemas)
- https://developer.close.com/api/overview/api-key-authentication.md
- https://developer.close.com/api/overview/pagination.md
- https://developer.close.com/api/overview/rate-limits.md
- https://developer.close.com/api/resources/opportunities/list.md
- https://developer.close.com/api/resources/opportunities/get.md
- https://developer.close.com/api/resources/opportunity-statuses/list.md
- https://developer.close.com/api/resources/pipelines/list.md
- https://developer.close.com/api/resources/lead-statuses/list.md
- https://developer.close.com/api/resources/custom-fields.md
- https://developer.close.com/api/resources/custom-fields/custom-fields-opportunity/list.md
- https://developer.close.com/api/resources/activities/opportunity-status-changes/list.md
- https://developer.close.com/api/resources/activities/notes/list.md
- https://developer.close.com/api/resources/activities/calls/list.md
- https://developer.close.com/api/resources/activities/emails/list.md
- https://developer.close.com/api/resources/tasks/list.md
- https://developer.close.com/api/resources/leads/list.md
- https://developer.close.com/api/resources/contacts/list.md
- https://developer.close.com/api/resources/users/get-me.md
- https://developer.close.com/api/resources/users/list.md
- https://developer.close.com/api/resources/organizations/get.md
- https://developer.close.com/api/resources/unsubscribed-emails/list.md
- https://help.close.com/docs/api-keys-oauth


## Changed after review, 18 Dec 2026

- Notes, calls, emails, tasks and status changes are read for the last 25 months only (`date_created__gte`), oldest first (`_order_by=date_created`). That covers the rules' 24-month lookback and keeps busy accounts under Close's `_skip` ceiling. **Unverified:** that every activity list accepts both filters.
- An opportunity whose last status change is older than that falls back to `date_updated` for its stage time.
