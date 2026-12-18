<!--
  Salvage pages for heyife.io, copy only. Not published.
  Text inside v2 markers is for the release (v2) only; text inside m1 markers is for
  the founder-test build (M1) only. Every [bracketed] value is a placeholder, filled
  at release. See docs/site/README.md.
-->

# Salvage on heyife.io: page copy

Four pieces:

1. The kit card on the heyife.io home page.
2. The Salvage page at heyife.io/salvage.
3. The banner on the static demo report.
4. The privacy note at heyife.io/salvage/privacy (draft; template-based, no lawyer review needed for launch).

The install guide (`install-guide.md`) is the page the "How to install" link opens.

Layout notes are in *italics*. Everything else is copy, word for word.

---

## 1. Kit card, home page

*Goes in the Skill kits section, beside the GTM foundation and ICP kits. Same card build: tag, title, line, three offcut bullets, button. No email form on this card: the button goes straight to heyife.io/salvage.*

Section heading, proposed change from the current "free for your agents":

> The method I'm paid for,
> free for your team and your agents.

| Part | Copy |
| --- | --- |
| Tag | Free |
| Title | Salvage |
| Line | Your own deal history is your first signal. See which stalled and lost deals to reopen, in your currency. |
| Bullet 1 | Stalled and lost deals worth reopening |
| Bullet 2 | Matches why you lost to what you've shipped since |
| Bullet 3 | Runs on your machine, never writes without your yes |
| Note | Pipedrive now. HubSpot, Attio and Close in testing |
| Button | See a demo scan |

*Footer: add "Salvage" beside "Try Sift" as a text link to heyife.io/salvage, no out arrow (it stays on the site).*

---

## 2. heyife.io/salvage

*One screen first: hero, demo, download. Everything below it is for people who want to check before they install. Same header and footer as the home page. No chrome text on this page: the brand keeps chrome phrases to the home page's three moments. No price on this page.*

### Hero

| Part | Copy |
| --- | --- |
| Label | SALVAGE · FREE |
| Headline | Your own deal history is your first signal. |
| Lede | Salvage reads your Pipedrive, HubSpot, Attio or Close and shows, in your currency, which stalled and lost deals are worth reopening this week. It runs on your machine. Nothing is sent to heyife. |
| Primary button | See a demo report |
| Under it | No install, no email. |

### Demo preview

*A plate with the demo reveal, as on the Reveal screen but flat (no chrome on the site). The whole plate links to the demo report.*

| Part | Copy |
| --- | --- |
| Label | DEMO SCAN · NORTHWIND LEDGER, A MADE-UP COMPANY |
| Number | £[demo headline] |
| Under it | <!-- m1 -->is stalled in their CRM.<!-- /m1 --><!-- v2 -->is stalled or leaking in their CRM.<!-- /v2 --> |
| Line 1 | 7 deals were lost for SSO. You shipped SSO in June. £64,000. |
| Line 2 | 9 proposals have had no reply for 14+ days. £41,000. |
| Line 3 | [third line from the shipped demo scan] |
| Link | See the full demo report |

*Lines are quoted exactly as the demo reveal shows them, "You" included: they are app copy, changed only with Michael (Build brief, step 3 ASK). The demo numbers must come from the shipped demo database, not from this file. M1 demo: £154,500 from 42 findings. v2 demo: £212,400 from 61 (or £205,400 from 55 if F1 is cut). Lines 1 and 2 are the same in both; line 3 is L1 in M1 and B1 in v2.*

### Download

| Part | Copy |
| --- | --- |
| Above the button | Needs the free Claude Desktop app for Mac or Windows. [Get Claude Desktop] |
| Button | Download for Claude Desktop |
| Under it, small | Version [x.y.z] · [date] · [size] · SHA-256 [checksum] |
| Small links | How to install · Source on GitHub · Prefer the terminal? npx |
| Team note | On Claude Team or Enterprise, your admin may need to allow extensions. Or use npx. |

*"How to install" opens the install guide. "Prefer the terminal? npx" opens the install guide at its last section.*

### What it finds

*Label: WHAT IT FINDS. Four plates, each with its rule tag in a hairline box. Order as below.*

| Tag | Title | Copy |
| --- | --- | --- |
| Q1 | Stalled proposals | Proposals with no reply logged for 14 days or more. |
| L2 | Lost, now fixed | Deals lost for a feature you've shipped since. |
| L1 | Lost on timing or budget | Deals lost 3 to 12 months ago because the timing or the budget was wrong. |
| L3 | "Come back later" | Deals where someone said "try us in March", and March has been and gone. |

<!-- v2 -->
*Second row, label: WITH STRIPE, OPTIONAL.*

| Tag | Title | Copy |
| --- | --- | --- |
| B1 | Won, never paid | Deals marked won with no payment found in Stripe. |
| B2 | Paying, not in your CRM | Customers paying you who aren't in Pipedrive. Shown beside the total, not in it. |
| B3 | Failed payments | Payments that failed and nobody followed up. |
| C1 | Ex-customers on good terms | Customers who cancelled 6+ months ago and left on good terms. |
<!-- /v2 -->

Under the plates:

> Every number opens to the deals behind it. Code does the counting, not AI, and a tie-out check makes every total add up and tie to your records before it shows.

### How it works

*Label: HOW IT WORKS. Timeline with cut markers, 4 steps.*

| Step | Title | Copy |
| --- | --- | --- |
| 01 | Install | Add Salvage to Claude Desktop. Try the demo first: no key needed. |
| 02 | Connect | Paste the key for your CRM. It takes about 2 minutes. |
| 03 | Check | Quick setup: confirm your stages, lost reasons and who sells. About 3 minutes. |
| 04 | See it | Your number, three lines that name your deals, and the list to reopen this week. |

<!-- v2 -->
*Fifth step in the release:*

| Step | Title | Copy |
| --- | --- | --- |
| 05 | Act | Pick the deals to follow up. Each becomes a task for the deal owner in Pipedrive, after your yes. |
<!-- /v2 -->

Under it:

> A real number in about 15 minutes. The demo in 2.

### Safe to try

*Label: SAFE TO TRY. Three plates with forged checks.*

| Title | Copy |
| --- | --- |
| Runs on your machine | Your CRM data stays on your computer. Salvage talks only to your CRM<!-- v2 --> and Stripe<!-- /v2 -->. No analytics, no tracking. Nothing is sent to heyife. |
| <!-- m1 -->Reads only<!-- /m1 --><!-- v2 -->Reads, and only writes after your yes<!-- /v2 --> | Salvage reads your deals. <!-- m1 -->It doesn't write to Pipedrive at all.<!-- /m1 --><!-- v2 -->The one thing it can add is a follow-up task for the deal owner, after you approve it, and you can undo it. It never changes, reopens or relabels a deal, and never emails anyone.<!-- /v2 --> |
| Open to check | Free and open source under Apache-2.0. Your token stays in your computer's keychain, never in a file. |

### Get help with what it finds

*A step of its own in How it works on heyife.io/salvage, and a quiet block under the Salvage card on the home page. No price on the page: any price is only in the reply. A plain link to the form at heyife.io/#start or to hello@heyife.io, with nothing from the scan in it.*

| Part | Copy |
| --- | --- |
| Label | GET HELP |
| Heading | Get help (Salvage page step) / Salvage found something? (home page) |
| Copy | If the scan finds £10,000 or more, I'll walk you through it on a free 20-minute call. Otherwise you get a written reply, with any price in it. |
| Link | Tell me what it found (to heyife.io/#start), or email hello@heyife.io |
| Note | It's a plain link: nothing from your scan is sent unless you type it in. |

### Questions

*FAQ toggles, same as the home page.*

**What does it cost?**
Nothing. Salvage is free and open source, and you don't give an email to get it.

**What do I need?**
The free Claude Desktop app on a Mac or Windows computer, and Pipedrive, HubSpot, Attio or Close. You can try the demo without one.<!-- v2 --> Stripe is optional and adds billing checks.<!-- /v2 -->

**Does my data leave my computer?**
Not to heyife. Salvage reads your CRM<!-- v2 --> and Stripe<!-- /v2 --> from your computer and keeps the results in a folder there. When you ask Claude about your scan, Claude sees what Salvage shows it, through your own Claude account.

**Why does it need a key for my CRM?**
To read your deals. The token can do anything you can do in Pipedrive, so <!-- m1 -->Salvage only reads with it<!-- /m1 --><!-- v2 -->Salvage reads with it and only adds a follow-up task after your yes<!-- /v2 -->, the code is open to check, and Claude Desktop keeps it in your computer's keychain. Use an admin's token to see the whole team.

**Will it change anything in my CRM?**
<!-- m1 -->No. This version only reads.<!-- /m1 --><!-- v2 -->Only if you say yes, and only one thing: a follow-up task for the deal owner, which you can undo. It never changes, reopens or relabels a deal. Each rep gets at most 3 Salvage tasks due a day.<!-- /v2 -->

**Will it use up our Pipedrive API limit?**
No. The first read uses up to about 4,000 API tokens, and Salvage never uses more than a quarter of your daily allowance. If it gets there, it stops. Run the scan again the next day and it carries on where it stopped.

**How big is the number, really?**
The headline counts the full value of every deal it found. Beside it is a smaller figure, labelled as an assumption: we assume 10% of idle and 60% of leaking value is recoverable, shown next to the raw total. Every line opens to the deals behind it, and "Not right?" on any finding takes it out of the total.

**Is it only Pipedrive?**
Pipedrive, checked against real accounts. HubSpot, Attio and Close work too, but are not yet checked against a real account, and Salvage only reads them.

**We're on Claude Team or Enterprise.**
Your admin may need to allow extensions in Claude. Or run Salvage from the terminal with npx.

### Footer strip

*Small text, above the site footer.*

> Salvage is free and open source (Apache-2.0). Its numbers are estimates from your own data. It is not legal, financial or marketing-compliance advice: you decide every follow-up and follow the rules that apply to you. Provided as is.
>
> Privacy note · Licence · Report a security problem

*"Report a security problem" links to the address in `/.well-known/security.txt`.*

---

## 3. Demo report banner

*The static demo report (no scripts) carries the same banner as every demo screen in the app, at the top and pinned.*

| Part | Copy |
| --- | --- |
| Banner | Demo company. Made-up data. Northwind Ledger |
| Banner link | Now try yours |
| Footer | This is a made-up company, scanned by Salvage on [scan date]. Nothing here is a real deal. |

*"Now try yours" goes back to the Download section of heyife.io/salvage.*

---

## 4. Privacy note, heyife.io/salvage/privacy

*Draft. Before launch it needs the missing Article 13 items: lawful basis, retention, recipients, transfers and a complaints route (see the legal research in the private salvage-internal repo). Not legal advice.*

**Salvage privacy note**

Last updated [date].

**Who we are.** Salvage is made by [Michael's legal name], trading as heyife. Contact: [privacy address].

**What the app does with your data.** Salvage runs on your own computer. It reads your CRM (Pipedrive, HubSpot, Attio or Close)<!-- v2 --> and Stripe<!-- /v2 --> data with keys you give it, and keeps the results in a folder on that computer. heyife doesn't receive, store or have any way to reach that data. Your company stays in control of it.

**Claude.** When you use Salvage through Claude Desktop, Claude sees what Salvage's tools return, through your own Claude account and under your plan's terms. Salvage can't control other connectors you have switched on in Claude.

**If you get in touch.** Salvage sends me nothing, and Get help is a plain link to the heyife.io form with nothing from your scan in it. What you write there is handled like any enquiry, under the heyife.io privacy note.

**Your rights.** You can ask to see, correct or delete what I hold about you, or object to how I use it. Email [privacy address]. You can also complain to the Information Commissioner's Office (ico.org.uk).

**Cookies.** [What this page sets, if anything.]

---

## Words to keep

*For anyone editing this copy.*

- The product is **Salvage**, or **Salvage by heyife** where the brand needs saying.
- "Stalled and lost deals", "stalled", "leaking", "in your currency": the words the app uses. Never "idle" in user-facing text.
- Say "follow-up task", never "note" or "message", for what Salvage adds to Pipedrive.
- No em dashes. British spelling. £ before the number.
- Numbers never appear in this copy unless they come from the Spec or the shipped demo scan.
