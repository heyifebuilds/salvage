# Salvage by heyife

Salvage shows what your stalled and lost deals are worth, in your currency, the one your CRM uses. Try it in two minutes with the CRM you already connected in Claude, or give it a key of your own for the full picture. It reads Pipedrive, HubSpot, Attio, Close or any CRM you have connected in Claude. It runs on your own computer, inside Claude. Nothing is sent to heyife, not even a summary.

Free and open source under Apache-2.0.

![The Salvage report on the demo company: £154,500 stalled across 42 leaks, led by 7 deals lost for SSO, which has since shipped.](https://raw.githubusercontent.com/heyifebuilds/salvage/main/docs/images/demo-report.png)

*The demo report. Northwind Ledger is a made-up company that ships with Salvage, so you can try it with no key.*

## What it finds

- Proposals that have had no reply for 14 days or more
- Deals lost on timing or budget that are worth another look now
- Deals lost for a feature you have since shipped
- Deals that said "come back later", now due

Every amount comes from plain rules in the code, with the deals behind each number one click away. Claude explains the deals. It does not do the counting.

The report opens with your number and three lines that name the deals behind it. A tie-out check runs on every scan: every total must add up and every finding must tie to records in your CRM, or the report says so. Lost deals with a blank lost reason are counted as "could not check", not guessed at. Beside the total is a smaller figure, labelled as an assumption: we assume 10% of stalled and 60% of leaking value is recoverable, and the raw total is shown next to it.

If you mark a finding "Not right?", it stays out of the total in later scans too.

## Quick mode or full mode

**Quick mode: no key, no setup.** If you already connected your CRM in Claude (HubSpot, Pipedrive, Attio, Close or another), ask Claude to "run a Salvage quick scan". Claude reads your deals through that connection and hands them to Salvage. Salvage runs the same rules as full mode and does all the counting. It reads nothing itself, sends nothing and saves nothing. The answer says what it couldn't see, such as deals with no stage date.

**Full mode: the exact picture.** Give Salvage a key for your CRM, read only where your CRM offers it (a Pipedrive token can't be limited). It reads every deal and its whole history, so the numbers are exact. Salvage only reads; it never writes to your CRM. Scans are saved, so the next one shows which deals moved off the list. You also get the dashboard.

Start with quick mode. Move to full mode when you want exact numbers, a big pipeline read in seconds, or a key that can only read.

**Your own rules.** Every team defines stalled a little differently. Tell Claude yours: "for us a deal is stalled after 21 days", "anything lost to Bad timing is worth a look after 6 months". Quick mode takes them straight away; full mode asks in Quick setup. Values are checked against fixed limits (stalled after 3 to 90 days, for example), and every answer says which rules it used.

## Which CRMs

| CRM | Status | Key |
| --- | --- | --- |
| Pipedrive | Checked against real accounts | `SALVAGE_PIPEDRIVE_TOKEN`: your personal API token |
| HubSpot | Not yet checked against a real account | `SALVAGE_HUBSPOT_TOKEN`: a Service Key (Settings, Integrations, Service Keys) or an existing private app token, with read scopes for deals, companies, contacts, owners, notes, tasks, calls and meetings (email optional) |
| Attio | Not yet checked against a real account | `SALVAGE_ATTIO_TOKEN`: a workspace access token with read scopes |
| Close | Not yet checked against a real account | `SALVAGE_CLOSE_API_KEY`: an API key |

HubSpot, Attio and Close are built from each vendor's public API docs and tested against made-up replies in those shapes. Until each is confirmed on a real account, treat its numbers with extra care and tell us what looks wrong. Salvage only reads them: follow-up tasks are Pipedrive only. Attio has no standard lost-reason field, so Quick setup asks which field holds it; Close asks the same, or uses the name of the lost status. Field mappings and what we couldn't confirm are in [docs/connectors/](docs/connectors/). Set one CRM's key per install.

## Install

**Claude Desktop (recommended).** Download `salvage.mcpb` from [heyife.io/salvage](https://heyife.io/salvage/), then in Claude Desktop go to **Settings**, **Desktop app**, **Extensions** and drag the file onto the page. Your CRM key is kept in your computer's keychain. The full guide is at [heyife.io/salvage](https://heyife.io/salvage/).

**From npm.** For Claude Code or another MCP client, with Node 22.13 or later:

```sh
claude mcp add salvage -- npx -y @heyife/salvage@0.1.5
```

That runs the demo, with no token. To scan your own CRM, set its key (see [Which CRMs](#which-crms)) in your MCP client's settings for Salvage. Your client keeps that setting in its own config file, not the keychain, so use the `.mcpb` if that matters to you. `SALVAGE_DATA_DIR` sets where the database lives (default `~/Salvage`). Pick a folder that doesn't sync to the cloud.

Then ask Claude: "Show me the Salvage demo", "Run a Salvage quick scan" (with your CRM already connected in Claude) or "Run my Salvage scan" (with a key).

## What Claude can do with it

| Tool | What it does |
| --- | --- |
| `quick_scan` | Quick mode: scans the deals Claude read through the CRM you already connected, with the same rules. Reads, sends and saves nothing |
| `run_scan` | Full mode: reads your CRM into the local database with your key and runs the rules |
| `get_scan_summary` | The headline amount, the count for each rule, the three lines that name your deals, the assumption beside the total, the tie-out check, and a Get help link (a plain link to heyife's contact page: nothing is sent) |
| `list_leaks` | The deals behind each number, up to 50, each with a link to the deal in your CRM. Filter by rule, bucket or rep, with totals per rep |
| `get_deal_context` | One deal and the records behind its finding |
| `pipeline_review` | Full mode: the weekly pipeline review from your last scan. Stalled deals and why, by owner; what changed since a day, close dates that slipped included (Salvage keeps a daily copy of each deal to tell); a CRM check; lost deals by reason; or board numbers for a period with a CSV of the deals behind them |
| `quick_review` | Quick mode: the same review from the deals Claude read through the CRM you already connected. Slipped close dates need full mode. Reads, sends and saves nothing |
| `clients_overview` | For fractional leaders: one row per client, from each client's last scan, read only. Set `SALVAGE_CLIENTS_DIR` to a folder that holds one Salvage data folder per client |
| `open_dashboard` | A fresh link to the local dashboard |
| `ping` | Checks Salvage is running |

None of these write to your CRM.

## Safety

- Reads your CRM with your own key. In this version it never writes to it.
- Talks only to your CRM's API. No analytics, no telemetry, no heyife server.
- The dashboard runs on 127.0.0.1 only, behind a one-time link.
- Text from your CRM is treated as untrusted and cleaned before Claude sees it.

Details, and what a local tool can't protect you from, are in [SECURITY.md](SECURITY.md). Report a security problem privately through GitHub's **Security** tab or to hello@heyife.io.

## Disclaimer

Estimates from your own CRM and billing data, using the rules shown. They are not financial, legal or accounting advice. Check before you act. Provided as is under Apache-2.0, without warranty. Not affiliated with Pipedrive or Stripe.

## Developers

Build, test and sandbox notes are in [docs/dev/README.md](docs/dev/README.md).
