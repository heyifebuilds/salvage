# HubSpot connector

Status: Not yet checked against a real account. Built 18 Dec 2026 from HubSpot's public developer docs, with anonymised fixtures in `fixtures/hubspot/`. Code: `server/hubspot/connector.js` (reads) and `server/hubspot/map.js` (pure mapping). Tests: `test/hubspot.test.js`.

## Auth

- Key: a HubSpot access token for one account, sent as `Authorization: Bearer <token>` to `https://api.hubapi.com` [2].
- Kind of token: a legacy private app access token. HubSpot says legacy private apps can no longer be created from 26 Oct 2026, though existing ones keep working [2]. The replacement is a Service Key (public beta since 10 Feb 2026), made by an admin under Settings, Integrations, Service Keys, with scopes picked per key [3]. Whether a Service Key is sent the same way is unverified.
- Scopes, read only: `crm.objects.deals.read`, `crm.objects.companies.read`, `crm.objects.contacts.read`, `crm.objects.owners.read`, plus the scopes HubSpot needs for notes, tasks, calls and meetings, and optionally `sales-email-read` for logged email. No write scope is needed or used.
- Kept in the OS keychain like the Pipedrive token. Never in files, SQLite, settings or logs.
- Read only in code: the allowlist in `connector.js` has GET routes only. Any other method or path is refused before the network.

## What we call

| Call | Why |
| --- | --- |
| `GET /account-info/v3/details` | `portalId` and `uiDomain` for deal links, `companyCurrency` [4]. If refused (403), deals carry no link and no fallback currency |
| `GET /crm/v3/pipelines/deals` | Stages, their order and won or lost metadata [5] |
| `GET /crm/v3/owners` (and `archived=true`) | Deal owners, including people who have left [6] |
| `GET /crm/v3/objects/deals` | Deals, with company and contact associations [1][7] |
| `GET /crm/v3/objects/companies`, `/contacts` | Orgs and people |
| `GET /crm/v3/objects/notes`, `/tasks`, `/calls`, `/meetings` | Touches on deals [8][9][10][11] |
| `GET /crm/v3/objects/emails` | Email direction and counts per deal [12]. Optional: a 403 means we carry on without email |

Lists ask for `limit=100` and follow `paging.next.after` until it is gone [1]. Every sync is a full pull. Rate limits are per 10 seconds (100 on Free and Starter, 190 on Professional and Enterprise) [13]; the shared client waits and retries on 429.

## Mapping

Every HubSpot id goes through `server/crm/ids.js`, so local ids are stable whole numbers.

| Neutral field | From |
| --- | --- |
| Deal `id` | `id` |
| `title` | `dealname` |
| `org_id` | First associated company (a "primary" association first) |
| `person_id` | First associated contact |
| `owner_id` | `hubspot_owner_id` |
| `pipeline_id`, `stage_id` | `pipeline`, `dealstage` (stage keyed by pipeline and stage id) |
| `status` | Won: `hs_is_closed_won` is true, or the stage is closed with probability 1.0. Lost: `hs_is_closed` is true and not won, or the stage is closed with probability 0.0. Else open [5] |
| `value` | `amount`, a string in major units ("1500.00") [7]. Blank gives null |
| `currency` | `deal_currency_code`, else the account's `companyCurrency` |
| `lost_reason` | `closed_lost_reason` (standard property, so no setup question) |
| `lost_time`, `won_time` | `closedate` when lost or won, else the date it entered its current stage |
| `stage_change_time` | `hs_v2_date_entered_current_stage`, else `hs_v2_date_entered_{stage}`, else the legacy `hs_date_entered_{stage}`, else null (Q1 then counts from `add_time`) [14] |
| `add_time`, `update_time` | `createdate`, `hs_lastmodifieddate` (record `createdAt`, `updatedAt` as fallbacks) |
| `last_incoming_mail_time` | Latest associated email with `hs_email_direction` `INCOMING_EMAIL` [12] |
| `last_outgoing_mail_time` | Latest associated email with direction `EMAIL` or `FORWARDED_EMAIL` |
| `email_messages_count` | Emails associated with the deal; null when email can't be read |
| `url` | `https://{uiDomain}/contacts/{portalId}/record/0-3/{dealId}` (only HubSpot `app*.hubspot.com` hosts) |
| `is_archived`, `is_deleted` | False; a deal missing from a full pull is retired as deleted by the shared sync |
| Activity | Tasks: done when `hs_task_status` is `COMPLETED`, done time `hs_task_completion_date`, else last modified; due date `hs_timestamp` [9]. Calls: done when `hs_call_status` is `COMPLETED` or blank, at `hs_timestamp` [10]. Meetings: done when `hs_meeting_outcome` is `COMPLETED`, or scheduled or blank with a start time already past [11]. One activity per linked deal |
| Note | `hs_note_body` with HTML stripped to text, at `hs_timestamp` [8]. One note per linked deal |
| Person | `firstname` `lastname`, `email`, first associated company, `country`. `hs_email_optout` true gives `marketing_status` `unsubscribed` (do not contact) |
| Org | `name`, `country`. `lifecyclestage` `customer` gives the label "Lifecycle stage: Customer", offered in Quick setup as the current-customer label |
| User | Owner `firstName` `lastName`; archived owners are inactive [6] |

## Not mapped

- Extra contacts and companies on a deal beyond the first.
- Email bodies, subjects and addresses: only direction, time and count are read.
- Line items, quotes, products, tickets, custom objects, custom deal properties.
- Deals in the recycle bin (`archived=true` on deals).
- Additional email addresses on a contact (`hs_additional_emails`).
- Subscription types other than "unsubscribed from all email".
- Writes of any kind: no HubSpot task is created yet.

## Unverified

- That `hs_v2_date_entered_current_stage` is the internal name of "Date entered current stage". Only the per-stage `hs_v2_date_entered_{stage_id}` pattern is in a public changelog, and a community post says custom stages may only have the legacy name.
- How a stage id is altered to make the per-stage property name (we lower-case it and turn other characters into underscores).
- `hs_task_completion_date` as the task completion time: not in the public docs, so the last modified time stands in.
- `hs_email_optout` as "Unsubscribed from all email": community sources only.
- Which scopes cover notes, tasks, calls and meetings, and that `sales-email-read` alone unlocks emails. Only a 403 on emails is treated as optional; any other 403 stops the sync.
- That `/account-info/v3/details` answers a private app or Service Key token (the reference lists an `oauth` scope).
- That Service Keys are sent as a Bearer token like private app tokens.
- Association `type` labels, and whether lists cap the associations returned per record.
- The won or lost reading where `isClosed` and `probability` disagree (HubSpot's own examples are inconsistent [5]).
- That `limit=100` is the largest page HubSpot allows on object lists (the reference gives no maximum).
- Whether HubSpot's 429 replies send `Retry-After` (the shared client waits a second and more without it).
- Meeting outcome values as sent by the API (upper case like `COMPLETED` is assumed); calls with no status are read as done.

## Sources

1. List deals reference: https://developers.hubspot.com/docs/api-reference/legacy/crm/objects/deals/get-deals.md
2. Legacy private apps: https://developers.hubspot.com/docs/apps/legacy-apps/private-apps/overview
3. Service Keys changelog: https://developers.hubspot.com/changelog/service-keys
4. Account details: https://developers.hubspot.com/docs/api-reference/account-account-info-v3/details/get-account-info-v3-details
5. Pipelines guide: https://developers.hubspot.com/docs/api-reference/crm-pipelines-v3/guide
6. Owners reference: https://developers.hubspot.com/docs/api-reference/legacy/crm/owners/get-owners.md
7. Deals guide: https://developers.hubspot.com/docs/api-reference/crm-deals-v3/guide
8. Notes guide: https://developers.hubspot.com/docs/api-reference/legacy/crm/activities/notes/guide.md
9. Tasks guide: https://developers.hubspot.com/docs/api-reference/legacy/crm/activities/tasks/guide.md
10. Calls guide: https://developers.hubspot.com/docs/api-reference/legacy/crm/activities/calls/guide.md
11. Meetings guide: https://developers.hubspot.com/docs/api-reference/legacy/crm/activities/meetings/guide.md
12. Emails guide: https://developers.hubspot.com/docs/api-reference/legacy/crm/activities/emails/guide.md
13. Usage guidelines: https://developers.hubspot.com/docs/developer-tooling/platform/usage-guidelines
14. Stage calculated properties: https://knowledge.hubspot.com/properties/stage-calculated-properties


## Changed after review, 18 Dec 2026

- Lost and won times now come from the time the deal entered its closed stage first, and `closedate` only when that is missing. `closedate` is the real close time only when HubSpot's close date automation is on; with it off it can be the expected (even future) date.
- Calls are spaced about 110 ms apart, to stay inside HubSpot's per-10-second limit.
