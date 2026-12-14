# Salvage by heyife

Finds money in lost, quiet and unbilled deals in Pipedrive (and Stripe, from v2). Runs on your machine. Nothing leaves it: Salvage sends heyife nothing, not even a summary. Get help in the dashboard is a plain link to the heyife.io form.

## Disclaimer

Estimates from your own CRM and billing data, using the rules shown. They are not financial, legal or accounting advice. Check before you act. Provided as is under Apache-2.0, without warranty. Not affiliated with Pipedrive or Stripe.

## Step 0: install spike

Proves a `.mcpb` with `node:sqlite` and a localhost page installs and runs on a Free Claude account, on Mac and Windows.

```sh
npm install
npm test            # ping, engine probe (node:sqlite and sql.js), page, Host check, stdout is MCP only
npm run pack:mcpb   # writes dist/salvage.mcpb, fails on any native module
```

### Manual check (each of Mac and Windows, Free Claude account)

1. Claude desktop app: Settings, Desktop app, Extensions, drag `salvage.mcpb` onto the page, Install, confirm. Leave the token blank.
2. In a chat: "ping Salvage".
3. Open the dashboard link it returns. The page shows `Engine: node:sqlite` or `Engine: sql.js`.
4. Note the Node version shown (Windows' built-in Node is still unverified).

If the install fails on Free: stop. M1 ships on npx and the scan page leads with the static demo report.

## Steps 1 and 2: the fake company, the M1 rules and the £

```sh
npm test    # rule fixtures, the £ and Sift, the seed, the Pipedrive connector, and the offline golden scan
```

The engine reads a neutral CRM model (`server/crm/model.js`). Pipedrive is one connector (`server/pipedrive/`); Attio, HubSpot or Close can be added later as connectors without touching the rules.

### Seeding Northwind Ledger in the Pipedrive developer sandbox

Pick a scan day 15 to 19 days ahead. D0 (seed day) is 15 days before it.

1. Optional: add sandbox users named Sam, Priya, Leo and Ana. The seed adds the labels it needs (person "Do not contact", organization "Customer") if they are missing.
2. `node scripts/seed-pipedrive.js --scan-day YYYY-MM-DD --phase create --dry-run` to see the plan and token cost (about 5,000).
3. On D-1: `... --phase create --live`, then `... --phase email-list`. It writes `fixtures/northwind/d-minus-1-<scan-day>.md`: the 6 draft emails with deal links and the steps (set email sharing to Shared first, send from a real mailbox, Bcc each deal's own Smart Bcc address).
4. On D0: `... --phase move-d0 --live` (starts the 14-day clock).
5. On D6: `... --phase move-d6 --live`.
6. On the scan day: `node scripts/check-scan.js --scan-day YYYY-MM-DD`. Pass = £154,500 from 42 findings, every trap held.

Live runs read `PIPEDRIVE_SANDBOX_TOKEN` and `PIPEDRIVE_SANDBOX_DOMAIN` (the sandbox's company domain, the part before `.pipedrive.com`), and write `fixtures/northwind/planted-<scan-day>.json` (commit it). Every phase checks the token's company domain first and refuses before any write if it is not the sandbox. Only ever use the sandbox token.

### Billing rules (v2, off in M1)

B1 (won, no payment found), B2 (paying, not in the CRM), B3 (failed or overdue) and C1 (ex-customer on good terms) run on a local Stripe copy (`server/stripe/`), only when `runScan` gets Stripe data and `SALVAGE_V2_STRIPE=1` (or `v2: true` in tests). There is no Stripe client yet: they run on Northwind's fixtures (`buildPlan({ scanDay, v2: true })`, `simulateBilling`). Golden without F1: £205,400 from 55 (leaking £38,900), untracked £10,800, 5 flagged. Tests: `test/billing.test.js`.

## Follow-up tasks (v2, off in M1)

Approve-and-send is built but off. It only runs with `SALVAGE_V2_WRITES=1` (sandbox testing). With it on, the dashboard gets a Follow-ups screen and Claude gets a `propose_action` tool that only queues. Each follow-up goes to Pipedrive as one task for the deal owner, never a note, after you click yes on its preview. Calls are limited to 4 activity routes (create, read one, list a deal's, delete one we made). Caps: 3 due per rep per working day, 15 open per rep, 60 writes a day, and nothing under 50 `x-daily-requests-left`. Every call is in the append-only `ledger` table, with undo. Tests: `test/queue.test.js`, against the stand-in Pipedrive.
