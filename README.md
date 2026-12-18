# Salvage by heyife

Salvage finds money in your lost and quiet deals in Pipedrive and shows it in your own currency. It runs on your own computer, inside Claude. Nothing leaves it: Salvage sends heyife nothing, not even a summary.

Free and open source under Apache-2.0.

![The Salvage report on the demo company: £154,500 idle across 42 leaks, led by 7 deals lost for SSO, which has since shipped.](https://raw.githubusercontent.com/heyifebuilds/salvage/main/docs/images/demo-report.png)

*The demo report. Northwind Ledger is a made-up company that ships with Salvage, so you can try it with no key.*

## What it finds

- Proposals that have had no reply for 14 days or more
- Deals lost on timing or budget that are worth another look now
- Deals lost for a feature you have since shipped
- Deals that said "come back later", now due

Every amount comes from plain rules in the code, with the deals behind each number one click away. Claude explains the deals. It does not do the counting.

## Install

**Claude Desktop (recommended).** Download `salvage.mcpb` from [heyife.io/salvage](https://heyife.io/salvage/), then in Claude Desktop go to **Settings**, **Desktop app**, **Extensions** and drag the file onto the page. Your Pipedrive token is kept in your computer's keychain. The full guide is at [heyife.io/salvage](https://heyife.io/salvage/).

**From npm.** For Claude Code or another MCP client, with Node 22.13 or later:

```sh
claude mcp add salvage -- npx -y @heyife/salvage@0.1.3
```

That runs the demo, with no token. To scan your own Pipedrive, set `SALVAGE_PIPEDRIVE_TOKEN` in your MCP client's settings for Salvage. Your client keeps that setting in its own config file, not the keychain, so use the `.mcpb` if that matters to you. `SALVAGE_DATA_DIR` sets where the database lives (default `~/Salvage`). Pick a folder that doesn't sync to the cloud.

Then ask Claude: "Show me the Salvage demo" or "Run my Salvage scan".

## What Claude can do with it

| Tool | What it does |
| --- | --- |
| `run_scan` | Reads Pipedrive into the local database and runs the rules |
| `get_scan_summary` | The headline amount and the count for each rule |
| `list_leaks` | The deals behind each number, up to 50 |
| `get_deal_context` | One deal and the records behind its finding |
| `open_dashboard` | A fresh link to the local dashboard |
| `ping` | Checks Salvage is running |

None of these write to Pipedrive.

## Safety

- Reads Pipedrive with your own token. In this version it never writes to Pipedrive.
- Talks only to Pipedrive. No analytics, no telemetry, no heyife server.
- The dashboard runs on 127.0.0.1 only, behind a one-time link.
- Text from your CRM is treated as untrusted and cleaned before Claude sees it.

Details, and what a local tool can't protect you from, are in [SECURITY.md](SECURITY.md). Report a security problem privately through GitHub's **Security** tab or to hello@heyife.io.

## Disclaimer

Estimates from your own CRM and billing data, using the rules shown. They are not financial, legal or accounting advice. Check before you act. Provided as is under Apache-2.0, without warranty. Not affiliated with Pipedrive or Stripe.

## Developers

Build, test and sandbox notes are in [docs/dev/README.md](docs/dev/README.md).
