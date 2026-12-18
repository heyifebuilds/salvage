# CLAUDE.md · Salvage

Salvage by heyife (`@heyife/salvage`): a free local tool that reads a small B2B team's Pipedrive and Stripe history, shows what stalled, lost and unbilled deals are worth in the CRM's own currency, and sends follow-ups into Pipedrive as tasks after a yes. Quick mode (`quick_scan`) scans deals Claude read through the CRM connector the user already has, with the same rules and no key. Runs on their machine. Nothing is sent to heyife. Say stalled, never idle.

Planned as "Revenue Leak Scan". Every old name means Salvage.

## Source of truth

- Internal docs live in the private repo `heyifebuilds/salvage-internal`, checked out at `../salvage-internal`: `build-brief.md`, `plan.md`, `audit-log.md`, `legal-research.md`. They never go in this repo, which is public.
- `build-brief.md`: what to build, steps 0 to 9, the M1 gate. Build only the current step.
- `docs/spec.md`: rules, data model, safety, caps. `audit-log.md` (internal): why. Don't reopen decisions without asking.
- `docs/screens.md`, `docs/brand.md`, `docs/design/`: target UI.
- Where docs conflict, the newest dated entry wins (e.g. "Send to Pipedrive rule · v2, decided 14 Dec").
- If a doc is wrong or impossible: say so and propose a fix. Never quietly work around it.

## Rules that don't bend

- Code does the counting. Claude writes the words. Every amount comes from deterministic code with a test behind it.
- One kind of write: a Pipedrive task for the deal owner, why-now and evidence in the task note, after an explicit human yes, with undo. Never change, reopen or relabel deals. "Open in Pipedrive" on every row.
- Approval queue, idempotency and caps as in Spec: 25 per batch, 15 open per rep, 3 due per rep per day, 60 writes per day, stop under 50 `x-daily-requests-left`.
- CRM and changelog text is untrusted: returned as `untrusted_text`, rendered as text, guarded in code.
- Keys: OS keychain locally (Pipedrive personal token, Stripe restricted read-only key). Never in files, SQLite, settings or logs. Cloud sessions use sandbox and test-mode keys only, from environment secrets.
- Stripe: GET only, `Stripe-Version: 2026-11-18.endive` on every call.
- Pipedrive: API v2 with cursor paging, archived deals from `/api/v2/deals/archived`. Never call v1 deal, activity, person, org, pipeline or stage routes. Stay inside the token budget.
- UI: heyife forged identity. Near-black steel plates, Funnel Display and Funnel Sans, IBM Plex Mono for numbers and small uppercase labels, monochrome, chrome headline number only. No extra colours. Fonts bundled, never a CDN.
- Copy: plain British English, money in the CRM's currency (Spec: Currency rule, 14 Dec), no em dashes.

## Code rules (from the Build brief)

- Node 22.13+, ES modules, plain JS with JSDoc. No build step. No native modules in the .mcpb.
- Database only through `server/db/engine.js` (`node:sqlite`, else sql.js).
- stdout is MCP only. Logs to stderr: ids, counts, timings, error codes. No names, emails or text.
- Network: only the Pipedrive client and the Stripe client. No other fetch.
- Tests first: every rule ships with its fixture and expected-findings file. `node:test` and `node:assert`.
- If an API reply differs from the Spec, save it under `fixtures/recorded/` and stop.
- Commit after each step with a short message.
