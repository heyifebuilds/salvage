# Screens (target UI)

Source: https://claude.ai/artifact/Ax8zwJfibLLvxmcmk34aiu

> Copied from the claude.ai artifact on 14 Dec 2026 so future sessions don't depend on the link.
> Working name in the source: "Revenue Leak Scan" / "Leak Scan". The product is now **Salvage** (npm `@heyife/salvage`). Read every old name as Salvage.
> Money: amounts show in the CRM's own currency (Spec: Currency rule, 14 Dec). The £ figures below are the GBP example; a USD account reads $.

Full HTML mock-ups: `design/screens/index.html` (+ `forged.js`, the tool shapes and melt). App parts: `design/components/index.html` (https://claude.ai/artifact/McEmWCaJiRpUti2gT8V5Q4).

The mock-ups load Google Fonts from a CDN. The real dashboard must not (CSP `default-src 'self'`, no network but Pipedrive and Stripe): fonts are bundled.

## Screens in the mock-up

| Screen | Release | Notes |
| --- | --- | --- |
| Welcome | M1 | Two plates: try the demo (peek £212,400 with split bar) / scan yours (Pipedrive key steps, "Stuck?" details). Optional Stripe and changelog row. "Runs on your machine. Nothing leaves it." |
| Quick setup | M1 | Backfill progress (records, token meter of 20 offcuts), 1 Stages toggles, 2 Lost reasons selects, 3 Who sells, 4 Labels, 5 What you've shipped (up to 10). "Approve and scan" saves version 1 |
| Reveal | M1 | Label, chrome headline number (IBM Plex Mono, chrome gradient), "is stalled or leaking in your CRM.", split bar (leaking solid / stalled hatched), legend, realistic line, untracked, 3 proof lines with rule tag, CTA, What's holding this back (3 cause plates), close, footer. M1 button: "See the 10 to reopen this week" |
| Leak list + Deal detail | M1 | Header £, filters (All, Leaking, Stalled, by rule, rep), rows grouped by bucket: mark, deal, org · rep · age, £, confidence bars, rule tag, reason, "Open in Pipedrive" + one state slot (Send as task / In queue / Check first / progress). Detail: why, evidence quote, timeline, task preview, draft, Not right? |
| Get help | M1 | Heading, one line that Salvage sends nothing, "Talk to Michael" button to the heyife.io form, "Your scan stays on this machine." Replaced the Share screen on 14 Dec (see Spec, Get help). The mock-up shows it |
| Approval queue | v2 | "N waiting. Nothing goes to Pipedrive until you say yes." Rep batches, flagged item, Check before it counts, How we count (settings diff), Done this week with Undo, toast |
| Weekly diff | v2 | Headline change, what came back, in hand with reps, new this week, sharpen prompt. Marks must follow the Build brief "Weekly diff marks" table (the mock uses the solid offcut for "wrote back", which that table forbids) |

## Visible text of the mock-up

```
Leak Scan screens
Leak Scan screens
Welcome
Quick setup
Reveal
Leak list
Share
Approval queue
v2
Weekly diff
v2
localhost:4817
Leak Scan
Back to the report
Pipedrive · Stripe ·
09:12
Demo company. Made-up data.
Northwind Ledger
Now try yours
See which stalled and lost deals to reopen, in your currency.
Try the demo · 2 minutes
Northwind Ledger · made up
£212,400
See the demo scan
No key needed
Scan yours · 2 minutes
In Pipedrive, click your name at the top right, then Company settings.
Click Personal preferences, then API. Or open app.pipedrive.com/settings/api.
Copy your token.
Paste it into Claude Desktop when it asks, or in Settings, Desktop app, Extensions, Revenue Leak Scan.
This token can do anything you can do in Pipedrive. This app only reads with it, and the code is open to check.
Connect
Stuck?
No API tab
Your admin needs to switch on API for you: Settings, Manage users, Permission sets, tick use API.
Only some reps' deals show
A token sees what its owner can see. Use an admin's token to scan the whole team.
Several Pipedrive companies
Each company has its own token. The link opens the last company you used.
Token rejected
That token didn't work. Copy it again from the API page. Only one token is active at a time.
Stripe key
optional · adds billing checks
Changelog
optional
Runs on your machine. Nothing leaves it.
Quick setup · about 3 minutes
Check how we read your CRM.
Read
300
deals,
1,180
activities,
640
notes
3,014 of 7,500 API tokens today
1 · Stages
Which mean "waiting on the buyer"?
Lead in
Qualified
Demo done
Proposal sent
Contract out
2 · Lost reasons
No SSO
Feature
Timing
Budget
Competitor
No decision
Do not contact
Other
Needed Xero sync
Feature
Other
Timing
Timing
Other
Budget
Budget
Other
Went with a competitor
Competitor
Other
Went quiet
Other
No decision
3 · Who sells
Sam Patel
92 deals
Priya
84 deals
Leo
70 deals
Ana
54 deals
Finance admin
0 deals
4 · Labels
Never contact
Do not contact · 8 people
None
Current customer
Customer · org label
None
5 · What you've shipped
SSO
Jun 2026
Remove
Xero sync
Aug 2026
Remove
2 of 10
Approve and scan
Saves version 1.
First scan · 14 Dec 2026
£212,400
is stalled or leaking in your CRM.
£38,900
leaking now
£173,500
stalled
from
61
leaks
If you win back a normal share:
about £41k
Plus
£10,800
paying but not in Pipedrive
L2
7 deals were lost for SSO. You shipped SSO in June.
£64,000
Q1
9 proposals have had no reply for 14+ days.
£41,000
B1
4 won deals have no payment found in Stripe.
£26,600
Review 10 to send
See all 61
What's holding this back
Nobody owns lost deals once they close.
A reactivation play, tested on half and held back on half.
Proposals have no follow-up rule.
A follow-up task on every proposal, day 3 and day 10.
Billing and the CRM don't talk.
Stripe connected to Pipedrive, so won means billed.
You can fix these yourself. Run the scan next week and it will show if it worked.
Or I can build them with you in two weeks. Michael, heyife.
Share this scan
Keep going on my own
Counted by code from your Pipedrive and Stripe. Nothing was sent to heyife.
£212,400
61 leaks · about £41k realistic
All
Leaking
Stalled
L2
Lost for SSO
Q1
No reply
All reps
Share your scan
Send Michael a summary, not your data.
This makes a one-page summary. You'll see every word before it leaves. This app sends nothing by itself.
Company name
Your name
Note to Michael
Add deal sizes and ages for the top 10
No names.
Email it from my mail app
Copy text for the heyife.io form
Save as file
Michael replies within 24 hours on working days.
Preview
1,412 / 1,800
Revenue Leak Scan: £212k
Scan 14 Dec 2026 · app 2.0.0 · Sift check passed
Pipedrive · 4 of 4 sellers seen · Stripe connected
£212,400 stalled or leaking
Leaking  £38,900
Stalled  £173,500
Untracked £10,800 (not in the total)
Flagged  9, not counted yet
By rule
L2 Lost, now shipped   10   £86,500
Q1 Stalled proposals      9   £41,000
B1 Won, never paid      4   £26,600
L1 Timing or budget   15   £15,000
B3 Failed payments      5   £12,300
L3 Come back later      8   £12,000
C1 Ex-customers         4   £12,000
F1 Slow first touch     6    £7,000
Coverage: Pipedrive, Stripe. Email 43%.
What's holding this back
- Nobody owns lost deals once they close.
- Proposals have no follow-up rule.
- Billing and the CRM don't talk.
Scan code NWL-7Q4K
Top 10, no names
£12,500 · 10 mo   £9,000 · 8 mo    £8,000 · 7 mo
£7,500 · 9 mo     £6,000 · 16 d    £5,500 · 16 d
£5,400 · 16 d     £5,200 · 16 d    £4,000 · 16 d
£1,500 · 7 mo
Holds
Scan date, app version, Sift check
CRM, plan, reps seen
£ by bucket and by rule
Coverage and the causes
A short scan code
Never holds
Deal, person or company names
Emails, phones, notes, quotes
Lost reason or changelog text
Stripe or deal ids
Keys, tokens, raw records
Scan 2 · 21 Dec 2026
Since 14 Dec:
£8,000
won or paid.
£6,200 back in play. £9,800 new. £41,000 in hand with reps.
What came back
Data room add-on · Kestrel
Won · Leo
£3,800
Seat expansion · Quill
Paid in Stripe
£4,200
Renewal · Corvel Health
Replied to the proposal · Priya
£5,200
Starter plan · Fenwick
New deal on the org · Ana
£1,000
SSO rollout · Brandt
Wrote back, still lost · Leo
£9,000
Pilot to paid · Tamsin
Wrote back, still lost · Sam
£1,500
40-seat rollout · Fennick
Task done, no reply yet · Priya
£12,500
In hand with reps
£41,000
New this week ·
4
Review 4 to send
Open the leak list
Now £208,000 from 61 leaks
Sharpen your number
Any rules like "never contact within 6 months"? Add them so the scan respects them.
13
waiting.
Nothing goes to Pipedrive until you say yes.
Copy a note for your reps
Just sent ·
from the leak list
Add these
Review one by one
The 10 to send ·
by rep
Sam
4 tasks · £18,400
due Wed to Thu
Acme renewal
Follow up: proposal stalled 16 days
£6,000
Pilot to paid · Tamsin
They said come back September
£1,500
Seat top-up · Wren
Follow up: proposal stalled 16 days
£5,400
Audit pack · Lindqvist
Follow up: proposal stalled 16 days
£5,500
Tell Sam before you add these. Nothing is emailed.
Add Sam's 4
Review one by one
Priya
2 tasks · £20,000
due Wed
40-seat rollout · Fennick
SSO shipped: back to Fennick
£12,500
Finance pack · Halden
Xero sync shipped: back to Halden
£7,500
Add Priya's 2
Review one by one
Priya
Corvel Health · £5,200
waits on its own
Corvel renewal changed in Pipedrive since this was made.
Rebuild preview
Skip
Leo
2 tasks · £13,000
due Wed
SSO rollout · Brandt
SSO shipped: back to Brandt
£9,000
Renewal · Pell
Follow up: proposal stalled 16 days
£4,000
Add Leo's 2
Review one by one
Ana
1 task · £8,000
due Thu
Group licence · Vale
SSO shipped: back to Vale
£8,000
Add task
Not now
Check before it counts ·
2
Yes to all with a quote
Lost reason for Brightway:
budget
.
"no budget until next year"
Note · 3 Mar
Yes
No
Mercer Studio in Stripe is
Mercer Studio Ltd
in Pipedrive.
mercerstudio.co on both
Email domain only
Yes
No
How we count
Checked
Changes the scan, not Pipedrive.
Proposal stages
+ Contract out
6 lost reasons moved out of
Other
Inbound
Website form
Hours
9 to 6, London
Save as version 2
Not now
Done this week
Task on Brook & Hale · Renewal
14 Dec 09:41
Undo
Task on Orbis · Onboarding pack
Undone 09:44
Weekly diff
Sharpen your number
Settings
Added 4 tasks for Sam.
Copy a note for Sam
Undo
Northwind Ledger, made up. Rows, filters and buttons work.
```

## CSS tokens

```css
color-scheme:dark;
--bg:#0a0a0b;
--s1:#101012;
--s2:#151518;
--line:rgba(255,255,255,.08);
--line2:rgba(255,255,255,.16);
--head:#f4f4f6;
--body:#cfcfd4;
--mute:#8e8e96;
--sil:#c9d1db;
--disp:"Funnel Display",system-ui,sans-serif;
--sans:"Funnel Sans",system-ui,sans-serif;
--mono:"IBM Plex Mono",ui-monospace,monospace;
--snap:cubic-bezier(.2,.85,.1,1)```
