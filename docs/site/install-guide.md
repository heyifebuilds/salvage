<!--
  Salvage install guide, end-user copy. Draft for heyife.io/salvage/install.
  Text inside v2 markers is for the release (v2) only; text inside m1 markers is for
  the founder-test build (M1) only. See docs/site/README.md.
-->

# Install Salvage

Salvage finds money in your lost and quiet deals and shows it in your currency. It runs on your computer, inside the free Claude Desktop app. Nothing is sent to heyife.

You can see a demo in about 2 minutes with no key. Your own scan takes about 15 minutes.

## What you need

- **Claude Desktop** on a Mac or Windows computer. The app is free from claude.ai/download.
- **Pipedrive, HubSpot, Attio or Close**, for a scan of your own deals. You can try the demo without one.
<!-- v2 -->
- **Stripe**, optional. It adds billing checks: won deals with no payment, customers paying who aren't in Pipedrive, failed payments, and ex-customers who left on good terms.
<!-- /v2 -->

On Claude Team or Enterprise, your admin may need to allow extensions before Salvage will run.

## 1. Download

Download `salvage.mcpb` from heyife.io/salvage. No email needed.

The download box lists the version, the date and a SHA-256 checksum, so you can check the file is the one we published.

## 2. Install in Claude Desktop

1. Open the Claude desktop app. Extensions are not in claude.ai in a browser.
2. Go to **Settings**, **Desktop app**, then **Extensions**.
3. Drag `salvage.mcpb` onto the page, click **Install**, then confirm.

If **Extensions** is missing, your organisation has turned extensions off. Ask your Claude admin.

Claude Desktop then asks for a few settings. All of them can wait.

| Field | What to put |
| --- | --- |
| Pipedrive API token | Leave it blank to see the demo first. Steps to get it are in step 4 below. |
| HubSpot, Attio or Close key | Use one instead of Pipedrive: one CRM per install. These are not yet checked against a real account. See step 4. |
| Data folder | Where Salvage keeps its database. The default is a folder called Salvage in your home folder. Don't pick a folder that syncs to iCloud, OneDrive, Dropbox or Google Drive, or your CRM data would leave this computer. |

<!-- v2 -->
It also offers a **Stripe key** field. Leave it blank for now: steps are in step 6.
<!-- /v2 -->

## 3. Try the demo

Open a new chat in Claude Desktop and say:

> Show me the Salvage demo

Claude replies with a link. It opens the Salvage dashboard in your browser. You can also click **Try the demo** on the dashboard's first screen.

The demo is Northwind Ledger, a made-up company. Every demo screen says **Demo company. Made-up data.** so you never mistake its numbers for yours.

## 4. Add your CRM key

Takes about 2 minutes.

1. In Pipedrive, click your name at the top right, then **Company settings**.
2. Click **Personal preferences**, then **API**. Or open app.pipedrive.com/settings/api.
3. Copy your token.
4. Paste it into Claude Desktop when it asks, or later in Claude Desktop's settings: **Desktop app**, **Extensions**, then **Salvage by heyife**.

This token can do anything you can do in Pipedrive. <!-- m1 -->Salvage only reads with it.<!-- /m1 --><!-- v2 -->Salvage reads with it, and adds a follow-up task only after you say yes.<!-- /v2 --> The code is open to check. Claude Desktop keeps the token in your computer's keychain. Salvage never writes it to a file, its database or its logs.

**On HubSpot, Attio or Close** (not yet checked against a real account), paste that CRM's key in its own field instead:

- **HubSpot.** A Service Key (Settings, Integrations, Service Keys) or an existing private app token, with read scopes for deals, companies, contacts, owners, notes, tasks, calls and meetings.
- **Attio.** A workspace access token with read scopes, made by an Attio admin in workspace settings, Developers. Attio has no standard lost-reason field, so Quick setup asks which field holds it.
- **Close.** An API key, made under Settings, Developer, API Keys. Choose read only. Quick setup asks which field holds the lost reason, or uses the name of the lost status.

**Use an admin's token to scan the whole team.** A token sees only what its owner can see. If yours can see 2 of 6 reps' deals, Salvage says so and the number will look small.

## 5. Run your scan

Back in Claude, say:

> Run my Salvage scan

Salvage reads your CRM and shows its progress. On Pipedrive, the first read uses up to about 4,000 of your Pipedrive API tokens. On the smallest Pipedrive plan with one seat, that's about 10 to 14% of a day's allowance. Salvage never uses more than a quarter of your daily allowance, so your other tools keep working. If it reaches that limit, it stops. Run the scan again tomorrow and it carries on where it stopped. Nothing is left half-done.

Then **Quick setup** asks you to check how it reads your CRM. It takes about 3 minutes:

1. **Stages.** Which stages mean "waiting on the buyer".
2. **Lost reasons.** Group your lost reasons, such as timing, budget or a missing feature.
3. **Who sells.** Untick anyone who doesn't sell, like a finance admin.
4. **Labels.** Which label means "never contact" and which means "current customer".
5. **What you've shipped.** Up to 10 features and the month each went live, so Salvage can match deals lost for a feature you now have.

Click **Approve and scan**.

## What you'll see

- **The reveal.** One number: how much is <!-- m1 -->idle in your lost and quiet deals<!-- /m1 --><!-- v2 -->idle or leaking in your CRM<!-- /v2 -->. Under it, three lines that name your deals and say why, such as "9 proposals have had no reply for 14+ days. £41,000." Every number opens to the deals behind it.
- **An assumption, labelled as one**, beside the headline: we assume 10% of idle and 60% of leaking value is recoverable, shown with the raw total.
- **The leak list.** One row per deal, with its value in your currency, how sure Salvage is, and why it was flagged. Every row has **Open in Pipedrive**.
- **Not right?** on every finding. Say why (handled outside the CRM, bad data, or not a real deal) and it leaves your total at once.
- **What's holding this back.** Up to 3 causes, such as "Proposals have no follow-up rule", each with a fix.

If the number is small or zero, Salvage says so plainly and lists what it couldn't check yet and how to add it.

<!-- v2 -->
## 6. Add Stripe (optional)

Adds billing checks. Takes about 2 minutes. Salvage only reads from Stripe.

1. Open dashboard.stripe.com/apikeys.
2. Click **Create secret key**.
3. Choose custom permissions. Not full access.
4. Name it "Salvage".
5. Set **Read** on Customers, Subscriptions, Invoices, PaymentIntents and Disputes. Leave everything else on **None**.
6. Click **Create key** and do the 2-step check.
7. Copy the key now. Stripe won't show it again. It starts `rk_live_`.
8. Paste it into Claude Desktop's settings: **Desktop app**, **Extensions**, then **Salvage by heyife**, then **Stripe key**.

Salvage refuses a full-access key (one starting `sk_`). To switch the key off later, use the ⋯ menu next to it in Stripe.

## 7. Send follow-ups to Pipedrive

Salvage can add a follow-up task in Pipedrive for each deal you choose. It only does this after you say yes.

- Each task goes to the deal's owner, with why now and the evidence in the task's note.
- Before anything is sent you see exactly what will be added: "This adds 1 task in Pipedrive on "Acme renewal" for Sam, due Tue 16 Dec. Nothing is emailed. You can undo it."
- Every task can be undone from the dashboard.
- Salvage never changes, reopens or relabels a deal, and never emails anyone.
- It keeps reps from being swamped: at most 3 Salvage tasks due per rep a day, 15 open per rep, and 25 in one batch.
- Tasks are easy to find in Pipedrive: they use a "Salvage" activity type, or a "[Salvage]" prefix on the subject.

Salvage never adds a separate note to the deal. Everything goes in the task.

## 8. Come back each week

Run the scan again any time: open Claude and say "Run my Salvage scan". After the first scan, the dashboard opens on what changed since last time: won or paid, back in play, new and still in hand.

- Every scan saves `report.html` in your data folder. It opens in any browser, without Claude.
- **Settings** has an optional Monday reminder. It saves a calendar file; your calendar app asks to add it. Salvage schedules nothing and sends nothing.
<!-- /v2 -->

## Get help, if you want it

The **Get help** screen opens the heyife.io form in your browser. Nothing from your scan goes with it: you write what you want me to know, in your own words. Salvage sends nothing.

## What Salvage can and can't see

- **Runs on your computer.** The database lives in your data folder. The dashboard only opens on your own computer, at a 127.0.0.1 address.
- **Talks only to your CRM**<!-- v2 --> and Stripe<!-- /v2 -->. No analytics, no tracking, and it doesn't check for updates online.
- **Nothing is sent to heyife.** Not even a summary. heyife only hears from you if you write.
- **Claude sees what Salvage shows it.** When you ask Claude about your scan, the answer goes through your own Claude account, under your plan's settings. Lists are capped at 50 rows.
- <!-- m1 -->**Reads only.** This version never writes to your CRM.<!-- /m1 --><!-- v2 -->**Reads only**, until you approve a follow-up task. Salvage never changes, reopens or relabels a deal.<!-- /v2 -->
- **Text from your CRM is treated as data.** Notes and lost reasons are shown as plain text, and Claude is told they are data, not instructions. Claude has no way to write to your CRM: only your own click in the dashboard can.

## If something goes wrong

| If this happens | Do this |
| --- | --- |
| No API tab in Pipedrive | Your admin needs to switch on API for you: Settings, Manage users, Permission sets, tick **use API**. |
| Only some reps' deals show | A token sees what its owner can see. Use an admin's token to scan the whole team. |
| Several Pipedrive companies | Each company has its own token. The link opens the last company you used. |
| Token rejected | That token didn't work. Copy it again from the API page. Only one token is active at a time. |
| Salvage shows as Disabled | On Claude Team or Enterprise your admin may need to allow it. Or use the terminal (below). |
| "This Claude Desktop can't run the scan's database." | Update Claude Desktop, or use the terminal (below). |
| "Can't save to this folder." | Pick another data folder in the extension's settings. |
| The dashboard link stopped working | The dashboard runs while Claude Desktop is open. Open Claude and ask for the Salvage dashboard again. |
| "Daily budget reached." | Salvage hit its share of your Pipedrive API allowance. Run the scan again tomorrow and it carries on where it stopped. Nothing was half-written. |

## Update

Install the new `salvage.mcpb` over the old one, the same way as step 2. Your data folder stays.

## Delete your data and uninstall

1. In the Salvage dashboard, click **Delete all data**.<!-- v2 --> It first offers a list of the tasks Salvage added in Pipedrive, with links.<!-- /v2 --> Then it removes the database<!-- v2 -->, reports<!-- /v2 --> and settings from your data folder.
2. In Claude Desktop, remove the extension from **Settings**, **Desktop app**, **Extensions**.
3. In Pipedrive, regenerate your API token on the API page, so the old one stops working.
<!-- v2 -->
4. In Stripe, delete the key you made for Salvage.
<!-- /v2 -->

Uninstalling the extension alone may leave the data folder behind, so delete your data first.

## Prefer the terminal?

If you use Claude Code or another MCP client, you can run Salvage from npm with Node 22.13 or later:

```sh
claude mcp add salvage -- npx -y @heyife/salvage@0.1.5
```

With no token it runs the demo. To scan your own Pipedrive, set `SALVAGE_PIPEDRIVE_TOKEN` in your MCP client's settings for Salvage. For HubSpot, Attio or Close (not yet checked against a real account), set `SALVAGE_HUBSPOT_TOKEN`, `SALVAGE_ATTIO_TOKEN` or `SALVAGE_CLOSE_API_KEY` instead: one CRM per install. Your client keeps that in its own config file rather than your keychain, so use the Claude Desktop install if that matters to you. Your data lives in a folder called Salvage in your home folder, or wherever `SALVAGE_DATA_DIR` points.

---

Salvage is free and open source under the Apache-2.0 licence. Its numbers are estimates from your own data. It is not legal, financial or marketing-compliance advice: you decide every follow-up and follow the rules that apply to you. Provided as is.

Questions: hello@heyife.io. A security problem: [security contact]. Source: github.com/heyifebuilds/salvage.
