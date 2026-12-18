# Attio connector plan

Status, 18 Dec 2026: the read side is built (`server/attio/`, read only, no writes, no email alpha, no stage history, no meetings or calls) and tested against made-up replies in Attio's documented shape. Not yet checked against a real account. Built differently from this plan: task `linked_records` are matched to deals by record id, because the docs list only people and companies as targets; a token with any read-write scope is refused.

Original status: plan only, written 14 Dec 2026 from Attio's public docs as they stood that day. Nothing here is built. Attio is a v3 item: the Build brief puts "Attio, then Close" after founders use the release, and the Spec scope table lists Attio under v3. This plan answers Audit log Round 2 gap 10 ("Attio and Close field mappings") for Attio.

The goal is the one PR 2 set up: rules, money and Sift read only the neutral CRM model in `server/crm/model.js`, and each CRM is a connector that maps into it. An Attio connector should add a client, a mapper and a sync, plus a few small, named changes listed under [What changes in Salvage](#what-changes-in-salvage). No rule should need Attio-specific code.

Every claim about Attio below carries a source number from [Sources](#sources). Anything marked **unverified** must be checked against a real Attio workspace before it is relied on, and a reply that differs goes under `fixtures/recorded/` as the CLAUDE.md rule says.

## In short

| Question | Answer |
| --- | --- |
| Can Attio feed the same rules? | Yes for Q1, L1, L2 and L3, with setup choices Pipedrive doesn't need: which stages mean won and lost, and which attribute holds the lost reason |
| Auth | A workspace access token made by an Attio admin, read scopes for scans, plus `task:read-write` for v2 follow-ups. OAuth doesn't fit a local tool with no server, because the token exchange needs the app's client secret [2][3] |
| How "lost" is found | The deal's `stage` status, mapped to won, lost or open in setup. Lost time is when that status value became active (`active_from`) [5][6] |
| How "quiet" is found | Time since the stage value became active, with no note, completed task, meeting or call linked to the deal since. Email direction needs the alpha List emails endpoint; without it Q1 runs in its fallback mode, as Pipedrive does at low email coverage [11][13] |
| Follow-ups | One Attio task per approved finding, assigned to the deal owner, linked to the deal and its person, with the why-now, draft and tag in the task text (2,000 characters at most). Undo deletes it [15][16][17] |
| Budget | No daily quota is documented. Reads are 100 a second, writes 25 a second, notes 10 a second [4][9], and record queries carry a score limit shared by every app on the workspace [4]. A first sync of the test CRM is about 175 calls |
| Biggest gaps | No standard lost-reason attribute; no "updated since" filter, so every sync is a full pull; email direction behind an alpha flag; imported deals may carry the import time as their stage time |

## Access and keys

Attio offers two kinds of token [2]:

| Option | Fits Salvage? | Why |
| --- | --- | --- |
| Workspace access token ("API key") | Yes | Made in workspace settings, Developers tab. "Admins can create and manage API keys", scopes are set when made and can be edited, "Tokens do not expire", available on all plans [3] |
| OAuth app | No, not for a local app | The token request needs `client_secret` [2a]. Shipping it inside a .mcpb would publish it. An unpublished app is also capped at 25 workspaces [2b] |

So setup asks the founder (who must be an Attio admin, or ask one) for a workspace access token with the scopes below. It is stored in the OS keychain beside the Pipedrive token, never in files, SQLite, settings or logs, as CLAUDE.md requires. Cloud sessions use a test workspace token from environment secrets only.

On start, `GET /v2/self` checks the token is active and lists its scopes and workspace [14]. While Salvage is read-only, setup refuses a token that has any write scope and asks for a new one with read scopes only. Even with a v2 token, the client refuses every write route except the two task routes (see Trust and safety).

| Scope | Why | When |
| --- | --- | --- |
| `object_configuration:read` | Objects, attributes, statuses, select options | Read |
| `record_permission:read` | Deals, companies, people | Read |
| `note:read` | Notes | Read |
| `task:read` | Tasks as touches, and our own tasks for caps and retries | Read |
| `user_management:read` | Workspace members (deal owners), needed by tasks endpoints | Read |
| `meeting:read` | Meetings linked to deals and people (beta, workspace token only) | Read |
| `activity_configuration:read`, `activity_record:read` | Logged phone calls (beta) | Read, optional |
| `email:read` | Email metadata for Q1 direction (alpha, granted per workspace on request) | Read, optional |
| `task:read-write` | Create and delete our follow-up tasks | v2 writes only |

Scopes per endpoint come from each endpoint page [7][9][10][12][13][15][16][25][32].

## What we read

All under `https://api.attio.com`. Paging rules from [8]; limits per endpoint from each page.

| Data | Call | Page | Rate | Feeds |
| --- | --- | --- | --- | --- |
| Token check | `GET /v2/self` | n/a | read | Setup |
| Deal attributes | `GET /v2/objects/deals/attributes` | n/a | read | Setup: find lost-reason, revisit and other attributes |
| Deal stages | `GET /v2/objects/deals/attributes/stage/statuses` | n/a | read | Stage map |
| Select options | `GET /v2/objects/{object}/attributes/{attribute}/options` [32] | n/a | read | Lost-reason map, do-not-contact and customer flags |
| Deals | `POST /v2/objects/deals/records/query` | limit and offset, default 500 [7] | read + score limit | All rules |
| Companies | `POST /v2/objects/companies/records/query` | 500 | read + score limit | Skips, domains |
| People | `POST /v2/objects/people/records/query` | 500 | read + score limit | Skips, emails, DNC |
| Notes | `GET /v2/notes` | limit 1 to 50, offset [9] | **10 a second** [9] | Q1, L2, L3, opt-out hold |
| Tasks | `GET /v2/tasks` | limit up to 1,000, offset [10] | read | Q1 touches, L3 touches, our caps |
| Meetings | `GET /v2/meetings` | cursor, limit up to 200 [12] | read | Q1 and L3 touches |
| Phone calls | `POST /v2/activities/phone_calls/records/query` | **unverified** | read | Q1 and L3 touches |
| Members | `GET /v2/workspace_members` | n/a | read | Owners, rep names |
| Stage history | `GET /v2/objects/deals/records/{id}/attributes/stage/values?show_historic=true` | up to 1,000 [6] | read | L1 and L3 candidates only |
| Emails | `GET /v2/emails?linked_object=people&linked_record_ids=…&sent_after=…` | cursor, up to 50 [13] | read | Q1 candidates only, if the alpha is granted |

Not used: SQL (`POST /v2/sql`, Ultra plan only, 2 a second [20][21]), webhooks (need a public URL, and Salvage runs on a laptop), list entries (see [Pipelines kept as lists](#pipelines-kept-as-lists)), comments and threads (possible later touches).

`POST .../records/query` is a read sent as a POST. The Attio client's allowlist lists it by method and path, as the Pipedrive client does, and the client refuses any other POST, PUT, PATCH or DELETE in read mode.

## Mapping into the neutral model

### IDs

Attio ids are UUIDs, and a record id is only unique with its object and workspace ids beside it [18]. The neutral model, the SQLite schema and settings all use whole numbers. The plan keeps them: a new `crm_ids` table maps each `(crm, kind, external_id)` to a local integer, and the connector maps before it returns anything. Rules, money, Sift, `findings.entity_key` and settings keep working unchanged. Status ids, select option ids and member ids go through the same map, so `settings.stages.proposal` and the label lists stay `number[]`.

Raw Attio records are kept in `raw_json` as for Pipedrive, so the UUID and `web_url` are never lost.

### Deal

| Neutral field | Attio source | Notes |
| --- | --- | --- |
| `id` | `id.record_id` via `crm_ids` | |
| `org_id` | `associated_company` record reference [5] | Single company |
| `person_id` | First of `associated_people` | Attio allows several. The rest go in `raw_json`, and skips check all of them (see Skips) |
| `owner_id` | `owner` actor reference, `referenced_actor_id` of a `workspace-member` [5][19] | |
| `stage_id` | `stage` status, `status.id.status_id` [6] | |
| `status` | `stage` status mapped through settings `stages.won` and `stages.lost`; anything else is open | Attio statuses carry no won or lost flag, only a title, `is_archived`, `celebration_enabled` and a target time [6a] |
| `value` | `value.currency_value` [5][22] | The docs say currency values don't support null [22]. What a deal with no value returns is **unverified** |
| `currency` | `value.currency_code` | One code for the whole attribute, never per deal [22]. All deals share it; fx comes from settings as now |
| `lost_reason` | Setup-chosen attribute: select option title, or text | No standard attribute exists. Attio's own win-back guide tells teams to add a "Lost reason" select [23] |
| `lost_time` | `stage.active_from` when the status is mapped lost | See [Finding lost and won](#finding-lost-and-won) |
| `won_time` | `stage.active_from` when the status is mapped won | |
| `stage_change_time` | `stage.active_from` | When the current stage value became active [6] |
| `add_time` | `created_at` | |
| `last_incoming_mail_time`, `last_outgoing_mail_time` | From the email check on Q1 candidates, or null | No mail fields on deals |
| `email_messages_count` | Null in backfill | Coverage is worked out differently (see Q1) |
| `is_deleted` | True when a deal we hold is missing from a full pull | Attio deletes are permanent and there is no deleted list [24] |
| `is_archived` | Always false | The record reply shows no archive state; in the list-records schema only statuses carry `is_archived` [7][24] |

New optional fields, added to the model for every connector to fill or leave out:

- `revisit_on` (YYYY-MM-DD): a structured revisit date from a setup-chosen date attribute. Attio's guide suggests a "Revisit on" date attribute next to "Lost reason" [23].
- `url`: the record's `web_url` [7], used for "Open in Attio" on every row.

### Activity

The neutral Activity is a touch. Attio spreads touches over three places (tasks, meetings, logged calls), plus email for Q1, so the mapper makes one Activity per source item per linked deal.

| Source | `done` | `add_time` | `marked_as_done_time` | `subject` and `note` | Links |
| --- | --- | --- | --- | --- | --- |
| Task [10] | `is_completed` | `created_at` | `completed_at` | `subject` = first line of `content_plaintext`; `note` = the whole text | `linked_records`, one Activity per linked deal; person = first linked person |
| Meeting [12] | Start time is before the scan date | Start time | Start time | `title` | `linked_records` |
| Phone call record [25] | True | `timestamp` (when it happened, not `created_at`) | `timestamp` | `title` | `linked_records` |
| Email (Q1 candidates only) [13] | n/a | n/a | n/a | n/a | Feeds the deal's mail times instead |

A task we wrote carries the `[rls:…]` tag in its text, so `isAppActivity` in `server/rules/context.js` already drops it through the `note` check. The mapper also drops any task whose `created_by_actor` is our own token, read from `/v2/self` (that the two ids match is **unverified**).

### Note

`content` = `content_plaintext` [9]. Never `content_markdown`: plain text needs no stripping and can't smuggle markup. Note `title` is put first as its own line, since a title can hold the point of the note. Parent is a single record (`parent_object`, `parent_record_id`): set `deal_id`, `person_id` or `org_id` to match. `add_time` = `created_at`.

### Person and org

| Neutral | Attio | Notes |
| --- | --- | --- |
| Person `emails` | `email_addresses[].email_address` [26] | |
| Person `org_id` | `company` record reference [26] | |
| Person `label_ids` | Option ids of a setup-chosen select attribute (for example "Do not contact"), or a checkbox mapped to one synthetic id | Attio has no labels |
| Org `label_ids` | Same, for a "Customer" flag on companies | Or a `categories` option [27] |
| Org domains | `domains[].domain` on the company [27] | Better than Pipedrive, where `context.js` infers domains from people's emails. The connector passes them through a new optional `Org.domains` field, merged with the inferred ones |

## Finding lost and won

1. **Stage map.** Setup reads the deal stages and proposes: a status with `celebration_enabled` set, or titled like "Won", is won; a status titled "Lost" is lost; the rest open. (That the default "Won 🎉" has `celebration_enabled` on is a guess, **unverified**.) The founder confirms in the setup interview; the default stages are Lead, In Progress, Won 🎉 and Lost [5], but workspaces rename and add them. Sift refuses a settings version where no stage is mapped lost, or where one stage is both.
2. **Lost time.** For a lost deal, `lost_time` = `active_from` of the current `stage` value. That is the time the deal entered Lost, which is what L1 and L2 need.
3. **Check on candidates.** For each L1 and L3 candidate only, one call with `show_historic=true` reads the stage history [6]. If the deal went Lost, reopened and was lost again, the last entry is kept, matching Pipedrive's `lost_time`. A few dozen calls, never in backfill.
4. **Imported deals.** A team that moved from another CRM may have every deal's stage set on import day, so `active_from` is the import time, not the real loss date. That would push lost deals into or out of the 3 to 12 month L1 window wrongly. Guard: if more than 20% of lost deals share an `active_from` within the same hour, the scan marks L1 and L2 findings on those deals Low, and setup asks whether a "Lost on" or "Close date" attribute holds the real date. A stage value written by an API token (its `created_by_actor` [19]) is shown in setup as a hint, not used on its own, since some teams move stages through other tools all the time. Attio does let importers write true history [6b], so some imports will be fine.
5. **Automatic losses.** Attio's guide suggests a weekly workflow that moves deals with no interaction for 30 days to Lost with the reason "Went quiet" [23]. Setup maps "Went quiet" to the `no_decision` group by default, so L1 ignores those deals.

### Pipelines kept as lists

Some Attio teams run their pipeline as a list of companies with a status attribute, instead of the Deal object, which is off by default and needs an admin to turn on [5][28]. List entries can carry status and currency attributes [28], so a later connector mode could read `POST /v2/lists/{list}/entries/query`. The plan leaves this out of the first Attio build: setup checks whether the Deal object has records and, if not, says "Salvage reads the Deals object. Your pipeline looks like it's a list, which isn't supported yet." See open question 3.

## Rules on Attio data

### Q1 · Stalled proposal

- **Proposal stages:** `settings.stages.proposal` holds the mapped status ids, chosen in setup as for Pipedrive.
- **Days quiet:** from `stage_change_time` (the stage `active_from`), as now.
- **Touches that stop it:** a note on the deal made after that time; a task linked to the deal completed after it; a meeting linked to the deal that started after it; a phone call record linked to the deal after it. Same logic as `server/rules/q1.js`, fed from Attio sources.
- **Email.** Deals hold no mail times. Two routes:
  - **With the List emails alpha** [13]: for each Q1 candidate (about 40 on the test CRM), one call with `linked_object=people`, up to 10 of the deal's people ids, `sent_after` = stage entry, `exclude_automated_participants=true`. An `inbound` email clears the finding; `outbound` only marks it Chased. Same as the Pipedrive per-deal mail check. The endpoint returns metadata only, never content [13], and must keep paging while `next_cursor` comes back, because a page can be short or empty mid-way [13].
  - **Without it:** Q1 runs in its existing fallback: confidence Medium, label "no reply logged in Attio". People and companies do have `last_email_interaction`, but it is enriched data, not on every plan, and gives a time and an owner, not a direction [11], so it can't tell a reply from a chase. See open question 2.
- **Coverage:** `emailCoverage` counts deals with `email_messages_count > 0`, which Attio can't fill. The connector reports coverage as the share of open proposal deals whose people have any `last_email_interaction`, and the label wording changes from "Pipedrive" to the CRM's name.

### L1 · Lost on timing or budget

Unchanged, once `lost_reason` and `lost_time` are mapped. The lost-reason map in settings takes Attio option titles exactly as it takes Pipedrive reasons. Attio's suggested options (Missing feature, Timing, Price, Competitor, No decision, Went quiet [23]) get default groups: feature, timing, budget, competitor, no_decision, no_decision.

### L2 · Lost, now fixed

Unchanged: exact match on the lost reason against features, as now. But Attio's suggested option "Missing feature" names no feature, so on a workspace that follows Attio's guide L2 finds little unless it also reads lost-deal notes. That would need `server/changelog/match.js` to accept notes as a source (open question 4).

### L3 · "Come back later"

Unchanged for text: lost reason (if text), notes and task subjects go through `findRevisits`. New: when `revisit_on` is set from the setup-chosen date attribute, L3 treats it as an explicit date (High). "No activity since" uses tasks, meetings and calls on the deal or its person.

### Skips

`skipFor` stays as it is, with these sources:

| Skip | Attio source |
| --- | --- |
| Current customer | Company has the setup-chosen "Customer" option or checkbox |
| Deal open on org | Any open deal on the same company |
| Deal open on domain | Company `domains`, plus domains inferred from people |
| Do not contact | **Any** associated person has the setup-chosen DNC option or checkbox, or the lost reason maps to `do_not_contact`. Attio's sequence unsubscribe list can only be added to over the API [29], not read, so it can't feed this |
| Opt-out hold | Opt-out phrases in notes, task text or lost reason, as now |

## Sync

- **Full pull each time.** Record queries filter on attribute values, and there is no "updated since" for records [7][30]. Notes and tasks have no time filter either [9][10]. So every sync re-reads everything, compares with the local copy, writes `deal_snapshots` and `deal_events` as now, and marks missing deals deleted.
- **Pacing.** One call at a time, about 4 a second, which also keeps notes under their 10 a second limit. That stays well under 100 reads a second [4] and leaves room in the score-based limit on record and entry queries, which is shared across every app and token on the workspace in a 10-second window [4].
- **On 429:** wait until the `Retry-After` time and retry the same call; a 429 means the request wasn't processed [4]. Three 429s in a row stop the sync, save the cursor in `sync_runs.cursor_json` and resume next run. A single query whose own score is over the per-query limit should not be retried as it is: Attio says to make the query simpler [4]. How to tell that 429 from a window 429 is **unverified**; until it is known, the three-in-a-row rule covers both.
- **Cost on the test CRM** (3,000 deals, 1,500 companies, 4,000 people, 6,000 notes, 20,000 tasks): deals 6, companies 3, people 8, notes 120, tasks 20, meetings about 10, setup calls about 8. About **175 calls, under a minute** at 4 a second. Q1 email checks add about 40. L1 and L3 stage history adds up to about 60. No documented daily cap, so there is no token budget screen for Attio; the sync screen shows calls and time instead.
- **Plans.** API keys are available on all plans [3]. The pricing page doesn't state API limits per plan; call intelligence and sequences are on Pro and up, SQL on Ultra [20]. Free has 3 objects, so people, companies and deals fit [20]. Salvage must work on any plan with only notes, tasks and meetings as touches, and treat email data as a bonus.

## Follow-ups as Attio tasks (v2 write)

The Send to Pipedrive rule (14 Dec) carries over as the "Send to CRM" rule: one kind of write, a task for the deal owner, after an explicit yes, with undo. No deal is changed, relabelled or moved. Tasks only, never notes (decided 14 Dec): no Attio note is ever written, not even as a setting.

### The call

`POST /v2/tasks` [15]:

| Field | Value |
| --- | --- |
| `content` | The whole task text (below), plain text, at most 2,000 characters [15] |
| `format` | `plaintext` (the only value) [15] |
| `deadline_at` | Next working day for that rep, at most 3 due per rep per day, biggest £ first. ISO 8601. Whether a date-only value shows without a time in Attio is **unverified**: test, record the reply, then pick midnight in `settings.time_zone` converted to UTC if a time is required |
| `is_completed` | false |
| `linked_records` | `[{target_object: "deals", target_record_id}, {target_object: "people", target_record_id}]` for the deal and its first person [15] |
| `assignees` | `[{referenced_actor_type: "workspace-member", referenced_actor_id: owner}]`. Only workspace members can be assignees [15] |

Attio tasks have one text field, no subject, no type and no separate note. The Pipedrive subject, why-now, draft and footer become one block:

```
[Salvage] Follow up: proposal stalled 18 days

Proposal sent 28 Nov. No reply, call or note since. £6,000.

DRAFT, NOT SENT. Copy it into your own email if it helps.
Hi Dana, just checking ...
Sam Patel, Northwind Ledger. If the timing's not right, just say and I'll stop following up.

Added by Salvage after Jo said yes on 15 Dec. Not right? Tick it done and say why. [rls:a_812]
```

Budget: subject line about 60, why-now 280, draft with footer under 1,200 (the Spec's cap), header and end lines about 180. About 1,720, under 2,000. Code builds it from a fixed template, counts characters, and blocks the item (state `blocked`, reason "task text too long") rather than cutting the draft. The tag stays last so it is never cut. Rich text, links and @mentions aren't supported in API-made tasks [15], which suits the "rendered as text" rule.

### Retry safety

No idempotency key is documented. After a timeout, code never re-sends blind: it lists `GET /v2/tasks?linked_object=deals&linked_record_id={deal}&is_completed=false` [10] and looks for the `[rls:{action_id}]` tag in `content_plaintext`. Found means done; not found means safe to send once.

### Undo

1. `GET /v2/tasks/{id}` [16].
2. Compare with the ledger. Tasks have no `updated_at`, so compare `is_completed`, `deadline_at`, `assignees` and `linked_records`. Only those four fields can be changed after creation [17], and the text can't be edited at all, so this catches every edit. If any differ, ask again: "Sam changed this task in Attio since. Remove it anyway?"
3. `DELETE /v2/tasks/{id}` [16]. Attio deletes are permanent [24], unlike Pipedrive's 30-day soft delete. The undo screen says so.

### Caps and limits

Salvage's own caps stand: 25 per batch, 15 open per rep, 3 due per rep per day, 60 writes per day. "Open per rep" reads `GET /v2/tasks?assignee={member}&is_completed=false` [10] and counts tasks with our tag. Attio has no `x-daily-requests-left` header, so the Pipedrive "stop under 50" check has no twin. In its place: writes go one at a time, well under 25 a second [4]; any 429 waits for `Retry-After`; a second 429 in one batch stops the batch and leaves the rest `ready`.

### What reps see

- The task in Attio's task list and on the deal and person record pages, assigned to them.
- "View in Attio" for the founder: tasks have no type to filter on, so the `[Salvage]` prefix is the marker. Whether Attio's task views can filter on text or on "created by" is **unverified**.
- **Check before building:** Attio workflows have a "Task created" trigger [31]. Setup can't list a workspace's workflows over the REST API (**unverified**), so setup warns in words: "If you have Attio workflows that start on Task created, they will run for these tasks too." Same idea as the Pipedrive "activity added" check.

## Trust and safety

- **Untrusted text.** Note titles and text, task text, lost-reason option titles, stage titles, company and person names, meeting titles and email subject lines are CRM text: returned as `untrusted_text`, rendered as text, never as markup. Read plain text only (`content_plaintext`), never markdown.
- **Network.** One Attio client, holding the allowlist by method and path, beside the Pipedrive and Stripe clients. Read mode refuses every write route. Write mode allows only `POST /v2/tasks` and `DELETE /v2/tasks/{id}`.
- **Logs.** Ids, counts, timings and error codes to stderr, as now. UUIDs are fine to log; names, emails and text are not.
- **Email metadata.** If the alpha is granted, checks run on candidates only, as the Spec's mail checks do, and results go in `mail_checks`. The subject line is untrusted text like any other CRM text.

## What changes in Salvage

Code, when the Attio step starts (none of this is in PR 2):

| Change | Where | Why |
| --- | --- | --- |
| `crm_ids` table | `server/db/schema.sql`, `store.js` | Map UUIDs to local integers |
| Optional `revisit_on`, `url` on Deal; optional `domains` on Org | `server/crm/model.js` | Attio gives these directly |
| Domains from `Org.domains` merged with inferred | `server/rules/context.js` | Small change, keeps Pipedrive behaviour |
| L3 reads `revisit_on` as explicit | `server/rules/l3.js` | Attio's revisit attribute |
| Q1 label uses the CRM name | `server/rules/q1.js` | "no reply logged in Attio" |
| `crm` block in settings: `kind`, `stages.won`, `stages.lost`, `lost_reason_attribute`, `revisit_attribute`, `dnc_attribute`, `customer_attribute` | `server/settings/schema.js` | Setup choices Attio needs; Sift checks them |
| `server/attio/client.js`, `map.js`, `sync.js` | new | Mirrors `server/pipedrive/` |
| Fake Attio | `scripts/northwind/fake-attio.js` | Same Northwind data, Attio shapes, so the golden £154,500 from 42 is checked through Attio too |

Docs to amend at that point, with Mikes' yes (rules don't bend without one):

- CLAUDE.md "Network: only the Pipedrive client and the Stripe client" gains "and the Attio client".
- CLAUDE.md "Keys" gains the Attio workspace token.
- CLAUDE.md and the Spec write rule: "a Pipedrive task" becomes "a task in the founder's CRM".
- Spec Data access and Token budget gain an Attio section from this plan.

## Tests

- `fixtures/attio/` with recorded-shape replies for each endpoint above, built from the doc examples, then replaced with real replies from a test workspace.
- Mapper tests: each Deal field above, including a deal with two people, a deal with no value, a stage not in the map, a deal that went Lost twice.
- Lost-time guard test: 30 deals lost in the same hour are marked Low.
- Rule parity: the Northwind seed through fake Attio gives the same Q1, L1, L2 and L3 findings and £ as through fake Pipedrive, except where Attio data differs by design (listed in the expected file).
- Client tests: allowlist refusals, 429 with `Retry-After`, three 429s in a row stop and save the cursor, notes paced under 10 a second.
- Write tests (v2): 2,000-character cap blocks, tag-search retry, undo compare on each of the four editable fields.

## Open questions for Mikes

1. **When.** The brief puts Attio after the release is used. Keep it there, or move it earlier because founders ask for it? Recommend keeping it, and asking each M1 founder which CRM they use.
2. **Q1 without email direction.** If a workspace hasn't got the List emails alpha, should Q1 (a) run as today's fallback, Medium with "no reply logged in Attio", or (b) also skip deals whose people show any email interaction since the stage change? Recommend (a): the task goes to the rep, who knows whether they had a reply, and (b) would hide every deal where the rep chased.
3. **List-based pipelines.** Support Attio pipelines kept as lists in the first Attio build, or Deals object only? Recommend Deals only first, and count how many founders hit the "looks like a list" message.
4. **L2 on notes.** Attio's suggested lost reason "Missing feature" names no feature. Let L2 match feature names in lost-deal notes too? It would change L2 for Pipedrive as well. Recommend yes, as a v2 change with its own fixture, since Pipedrive teams also write the detail in notes.
5. **Apply for the email alpha** under the heyife account now, so the answer is known before the build? Recommend yes; it costs one email to support@attio.com [13].

## Unverified, to check in a test workspace

- Records query: real maximum `limit`, and whether all values come back with `active_from` in a query reply (the docs show it on value objects [6][7]).
- Phone call activity record query: paging and limits.
- A deal with no `value`: empty array or zero.
- `deadline_at` with a date only.
- Task views: filter by text or creator.
- Workflows: any way to list them over the API.
- Whether a suspended member still shows as a deal owner, and how tasks behave when assigned to one.
- Meetings: whether `start` comes as a timestamp or a date for all-day events (the schema has both shapes [12]).

## Sources

All read 14 Dec 2026.

| # | Source | What it says |
| --- | --- | --- |
| 1 | [Attio REST API overview](https://docs.attio.com/rest-api/overview) | JSON over HTTPS; links to auth, rate limits, paging |
| 2 | [Authenticating requests](https://docs.attio.com/rest-api/guides/authentication) | OAuth or API key; scopes; token levels; Bearer header |
| 2a | [OAuth token endpoint](https://docs.attio.com/docs/oauth/token) | `client_secret` required |
| 2b | [Private invites: installation limit](https://docs.attio.com/share/private-invites) | Unpublished apps: 25 workspaces |
| 3 | [Help: Generating an API key](https://attio.com/help/apps/other-apps/generating-an-api-key) | Admins create keys; scopes; no expiry; all plans |
| 4 | [Handling rate limits](https://docs.attio.com/rest-api/guides/rate-limiting) | 100 reads and 25 writes a second; 429 with Retry-After; score limits on record and entry queries, 10-second window, shared across apps |
| 5 | [Deals object](https://docs.attio.com/docs/standard-objects/standard-objects-deals) | Off by default, admin turns it on; `name`, `stage`, `owner`, `value`, `associated_people`, `associated_company`; default stages |
| 6 | [Status attribute](https://docs.attio.com/rest-api/attribute-types/attribute-types-status) and [List record attribute values](https://docs.attio.com/rest-api/endpoint-reference/records/list-record-attribute-values) | Status values carry `active_from`; filter on it; `show_historic`, up to 1,000, not for COMINT or enriched attributes |
| 6a | [List statuses](https://docs.attio.com/rest-api/endpoint-reference/attributes/list-statuses) | Status fields: title, is_archived, celebration_enabled, target_time_in_status |
| 6b | [Write record attribute values](https://docs.attio.com/rest-api/endpoint-reference/records/write-record-attribute-values) | Replaces value history, for migrating historic data |
| 7 | [List records](https://docs.attio.com/rest-api/endpoint-reference/records/list-records) | `POST /v2/objects/{object}/records/query`; filter, sorts, limit default 500, offset; `web_url`, `created_at` |
| 8 | [Paginating API results](https://docs.attio.com/rest-api/guides/pagination) | Limit and offset, or cursor with `next_cursor` |
| 9 | [List notes](https://docs.attio.com/rest-api/endpoint-reference/notes/list-notes) | 10 a second; limit 1 to 50; `content_plaintext`, `content_markdown`, `created_at`, single parent |
| 10 | [List tasks](https://docs.attio.com/rest-api/endpoint-reference/tasks/list-tasks) | Limit to 1,000; filters `linked_object`, `linked_record_id`, `assignee`, `is_completed`; task fields |
| 11 | [Interaction attribute](https://docs.attio.com/rest-api/attribute-types/attribute-types-interaction) | `last_email_interaction` on people and companies; type, time, owner; no direction; enriched, plan-limited |
| 12 | [List meetings](https://docs.attio.com/rest-api/endpoint-reference/meetings/list-meetings) | Beta; workspace token only; cursor, up to 200; linked record filter |
| 13 | [List emails](https://docs.attio.com/rest-api/endpoint-reference/emails/list-emails) | Alpha, request access; metadata only; `direction` inbound or outbound; up to 10 record ids; `sent_after`; short pages mid-way |
| 14 | [Identify](https://docs.attio.com/rest-api/endpoint-reference/meta/identify) | `GET /v2/self`; tokens don't expire |
| 15 | [Create a task](https://docs.attio.com/rest-api/endpoint-reference/tasks/create-a-task) | Plain text up to 2,000; required fields; linked records; workspace-member assignees only |
| 16 | [Get a task](https://docs.attio.com/rest-api/endpoint-reference/tasks/get-a-task) and [Delete a task](https://docs.attio.com/rest-api/endpoint-reference/tasks/delete-a-task) | Scopes and routes |
| 17 | [Update a task](https://docs.attio.com/rest-api/endpoint-reference/tasks/update-a-task) | Only `deadline_at`, `is_completed`, `linked_records`, `assignees` can change |
| 18 | [Slugs and IDs](https://docs.attio.com/docs/slugs-and-ids) | UUIDs; unique only with all sub-ids; system slugs stable across workspaces |
| 19 | [Actor reference](https://docs.attio.com/rest-api/attribute-types/attribute-types-actor-reference) and [Actors](https://docs.attio.com/docs/actors) | `workspace-member`, `api-token`, `system` |
| 20 | [Attio pricing](https://attio.com/pricing/usd) | Free, Plus, Pro, Ultra; objects per plan; call intelligence and sequences on Pro; SQL on Ultra |
| 21 | [Query SQL](https://docs.attio.com/rest-api/endpoint-reference/sql/query-sql) | Ultra only; 2 a second; beta |
| 22 | [Currency attribute](https://docs.attio.com/rest-api/attribute-types/attribute-types-currency) | One currency code per attribute; no null values |
| 23 | [Help: Re-engage closed-lost deals with sequences](https://attio.com/help/reference/how-to-guides/re-engage-closed-lost-deals-with-sequences) | Add "Lost reason" select and "Revisit on" date; suggested options; "Went quiet" workflow |
| 24 | [Archiving vs deleting](https://docs.attio.com/docs/archiving-vs-deleting) | Deletes are permanent; archive via `is_archived` where an object supports it |
| 25 | [Activities](https://docs.attio.com/docs/activities) and [List activity records](https://docs.attio.com/rest-api/endpoint-reference/activity-records/list-activity-records) | `phone_calls` system activity; `timestamp` vs `created_at`; beta |
| 26 | [People object](https://docs.attio.com/docs/standard-objects/standard-objects-people) | `email_addresses`, `company`, `associated_deals` |
| 27 | [Companies object](https://docs.attio.com/docs/standard-objects/standard-objects-companies) | `domains`, `categories`, `team` |
| 28 | [Objects and lists](https://docs.attio.com/docs/objects-and-lists) and [List entries](https://docs.attio.com/rest-api/endpoint-reference/entries/list-entries) | Lists model processes; entries carry their own attributes |
| 29 | [Add emails to the unsubscribe list](https://docs.attio.com/rest-api/endpoint-reference/sequences/add-emails-to-the-unsubscribe-list) | Add-only endpoint for sequence opt-outs |
| 30 | [Filtering and sorting](https://docs.attio.com/rest-api/guides/filtering-and-sorting) | Operators per attribute type; no "updated since" |
| 31 | [Help: Workflows block library](https://attio.com/help/reference/automations/workflows/workflows-block-library) | "Task created" trigger |
| 32 | [List select options](https://docs.attio.com/rest-api/endpoint-reference/attributes/list-select-options) and [List attributes](https://docs.attio.com/rest-api/endpoint-reference/attributes/list-attributes) | Option and attribute routes for objects, lists and activities |


## Changed after review, 18 Dec 2026

- Won and lost are still guessed from stage titles, not from a founder-confirmed stage map (the map in this plan is not built yet). The guess uses whole words: a stage with celebration on or titled with the word "won" (not "won't") is won; "lost", "disqualified", "churned", "dead" or "rejected" is lost; anything else is open. Check this on a real workspace.
- Records are queried oldest first (`sorts` on `created_at`) so offset pages stay stable.
- Tasks only link to people and companies in Attio's docs, so a done task may not count as a touch on a deal: Q1 already runs in its Medium fallback on Attio.
