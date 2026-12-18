# Brand: heyife forged identity

Source: https://claude.ai/artifact/Juz45T3dxfhU6eAZxYijJa (identity) and https://claude.ai/artifact/McEmWCaJiRpUti2gT8V5Q4 (app parts)

> Copied from the claude.ai artifact on 14 Dec 2026 so future sessions don't depend on the link.
> Working name in the source: "Revenue Leak Scan" / "Leak Scan". The product is now **Salvage** (npm `@heyife/salvage`). Read every old name as Salvage.

> Money: amounts show in the CRM's own currency (Spec: Currency rule, 14 Dec). Read "£" below as any currency sign.

Full HTML: `design/brand/index.html`, `design/components/index.html`, shared shapes in `forged.js`. heyife.io copy for context: `design/heyife-io/`.

## Short version for the app

- Palette, monochrome only: off-white `#f4f4f6` (marks, headlines), silver `#c9d1db` (hairlines, details, sheen light), graphite `#4a4f57` (sheen dark band, quiet borders), near-black `#0a0a0b` (ground). App plates `#101012` / `#151518`, body `#cfcfd4`, mute `#8e8e96`. No other colours. Spec's red and amber become an inverted plate (red) and a silver edge (amber).
- Type: Funnel Display 500 headings (tight tracking), Funnel Sans body and buttons (600 for buttons), IBM Plex Mono 500 for every £, count and date (tabular figures) and small uppercase labels (11 to 12.5px, tracking .08em).
- Chrome only on the headline £ number. Every other £ is flat.
- Status marks are cut from the offcut: leaking = solid, stalled = outline, untracked = dashed, flagged = split. Confidence = 3 signal bars. Rule tag = mono id in a hairline box.
- State without colour: solid, outline, dashed, split, dimmed.
- Melts only: logo on load, a write landing (arrow to check), toggles opening. Rows, bars, filters move rigidly or not at all. Reduced motion: instant swaps, no sheen.
- Hover is light on steel: border sharpens, one sheen. No shadows, no lifting. Focus: 2px silver outline, 3px offset.

## App parts: visible text

```
Forged app parts
App parts
What the app needs on top of the site kit. Same steel. No new colours.
The big £ number · Reveal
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
10% stalled · 60% leaking
Beside it, not in it
£10,800
untracked: paying, not in Pipedrive
9
flagged for a human look
Compact · Leak list header
£212,400
stalled + leaking · about £41k realistic
Rules
Chrome only here. Every other £ is flat.
Status marks
All cut from the offcut. Solid is moving, outline is still, split needs a look.
Bucket
Leaking
B1 B3
Stalled
L Q C F
Untracked
B2
Flagged
look
Offcut by fill
Confidence
High
Medium
Low
Signal bars
Rule tag
Q1
L1
L2
L3
C1
B1
B2
B3
F1
Mono ID in a hairline box
Chips
Leaking
Stalled
Demo
Too few to judge
Filled is loud, dashed is not real
Deal rows
Deal first, £ beside it. Two actions per row, nothing else.
Deal
Value
Reason
Why now
Conf.
Act
Northwind Ledger demo data, made up.
Open
Row 1: a slightly lifted plate and the blade-cut bar on the left edge. Deal detail opens beside it.
Marked not right
Brightway: dimmed and struck, kept in place so the founder sees what they removed.
Flagged
Mercer Studio: £ in grey, because flagged money is not in the headline until someone says yes.
Row actions
Open in Pipedrive, or send as a task. The app reports; Pipedrive is where the work happens.
One slot, five states
Open in Pipedrive
Send as task
In queue
Screen pieces
Built for the four screens.
Proof line · Reveal
L2
7 deals were lost for SSO. You shipped SSO in June.
£64,000
Cause and fix · Reveal
Proposals have no follow-up rule.
A follow-up task on every proposal, day 3 and day 10.
Settings diff · Queue
Proposal stages
+ Contract out
Inbound
Website form
Evidence quote · Deal detail
"Needs SSO before IT will sign"
Lost reason · 18 Feb
Approval states
Uncast until you say yes.
Proposed
Approved
Written
Undone
Proposed
by you · from the reveal
This adds 1 task in Pipedrive on "Acme renewal" for Sam, due Wed 16 Dec. Nothing is emailed. You can undo it.
Add task
Not now
Approved
Writing · 1 of 1
This adds 1 task in Pipedrive on "Acme renewal" for Sam, due Wed 16 Dec. Nothing is emailed. You can undo it.
Adding
Written
15 Dec 09:41 · Jo said yes
Task added on "Acme renewal" for Sam, due Wed 16 Dec.
Undo
Copy a note for Sam
Undone
15 Dec 09:44 · task deleted
Task added on "Acme renewal" for Sam, due Wed 16 Dec.
Removed from Pipedrive. The finding stays on your list.
Stop · was red
This draft has a link that isn't on the deal. Check it before you say yes.
Check · was amber
Consent rules are stricter in this country. Check before sending.
Changed since
Acme renewal changed in Pipedrive since this was made.
Rebuild preview
Diff marks
For the weekly diff. Down is dimmed, never red.
Up
+£8,000
Won or paid
Down
−£4,800
Closed out or removed
New
4 new
New this week
Came back
2 back
Back in play
Won or paid
£8,000
2 deals
Back in play
£6,200
2 deals
Replied
3
of 10 followed up
New
£9,800
4 over £1,000
Removed
1
by Sam · Not right?
Progress on a finding · v2 rows
Acme renewal
In hand
Fennick Data
Chased
Tamsin & Co
Replied
Cut markers from the site timeline. Approving a task never moves the £; only a reply, reopen, win or payment does.
Leak type bars
Leaking in solid steel, stalled in hatched stock.
By rule · £ and count
Untracked, not in total
£10,800
Flagged for a look
9
By rep
Rule split is a sample for the demo company; totals match the S2 golden scan.
Form controls
State lives in the edge. Saved keys are never shown.
Toggles · Settings
Monday reminder
Add notes to deals
Write kind, on by default
Include drafts in tasks
Never emailed
Selects and filters · Leak list
Rep
All reps
Sam Patel
Priya
Leo
Ana
All
Leaking
Stalled
Q1
No reply
L2
Lost for SSO
Findings
Timeline
Evidence
Checks · Quick setup
Sam Patel
92 deals
Priya
84 deals
Leo
70 deals
Ana
54 deals
Finance admin · doesn't sell
0 deals
Key field · empty
Pipedrive token
This token can do anything you can do in Pipedrive. This app only reads with it, and the code is open to check.
Key field · checking, then accepted
Pipedrive token
Checking
Seeing deals from 6 of 6 reps.
Key field · refused
Stripe key · optional
This is a full-access key. Make a read-only one instead, it takes 2 minutes.
Empty and thin data
Honest number, then the next thing to connect. Never a dead end.
Small number · under £10k or 5 findings
£6,200
found. Your CRM is in decent shape.
Small numbers can be noise. Here's what we couldn't check yet:
Zero findings
No leaks found in what we can see.
What we could see:
140
deals,
2 of 6
reps, no billing.
Too few to judge · under 20 in a group
No £ and no bar, just a dashed hairline and the count, so a reader can see why.
Email fallback · under the headline
Stalled proposals are based on logged activity only.
Why?
Pipedrive keeps each rep's email private unless they share it, so this app can't see replies.
The Spec's amber line, as a silver-edged line with the split offcut. No pop-up. Each Q1 row also says "no reply logged in Pipedrive".
Toasts and progress
Bottom right. A write landing melts the arrow into a check.
Syncing Pipedrive
Deals 1,840 of 3,000
Activities next
Added 4 tasks for Sam.
Copy a note for Sam
Undo
API budget used today
3,014 of 7,500 tokens
25% of your 30,000
Offcut segments. Filled is used, outlined is our cap left. We never touch the other 75%.
Saved · back to Claude
Saved.
Back in Claude, say "carry on" and it picks up from here.
Stopped
Daily budget reached.
Sync picks up tomorrow. Nothing half-written.
Replay the write
Demo banner · every demo screen
Demo company. Made-up data.
Northwind Ledger
Now try yours
Rules for the app
Numbers in Plex Mono
Every £, count and date. Tabular figures so columns line up. Words stay in Funnel Sans.
State without colour
Solid, outline, dashed, split, dimmed. Spec's red and amber become an inverted plate and a silver edge.
Melts in the app
The logo on load, a write landing (arrow to check), and toggles that open. Rows, bars and filters move rigidly or not at all.
Hover is light on steel
Rows and cards sharpen their edge; buttons get one sheen. No shadows, no lifting.
```

## Identity: visible text

```
heyife identity: forged
Forged from one bar of steel
Like the metal-benders: one piece of steel, shaped into exactly the tool the moment needs. While it changes it goes liquid and loses all form. When it lands it is sharp, rigid and ready. Everything here is flat and cut from the same stock, so it all belongs together.
The mark
Replay
Liquid steel takes shape, then holds
Any tool it needs
the mark
Logo
The "hi" mark with heyife in Funnel Display, the site's headline type.
On dark
heyife
On light
heyife
One stock, three rules
Everything in the identity is made the same way. This is what makes it a system, not just a logo.
Construction
One bar width
Every stroke is the same thickness of steel.
Blade-cut ends
Ends are cut on a slant, all at the same angle, like steel off a blade.
One bend
Curves use the same bend, so a curve in the logo matches a curve anywhere else.
Type
Three families from Google Fonts. Funnel has a slightly squared, engineered feel that suits the steel. Headings sit tight, body text has room.
Aa
Funnel Display
Headings and the wordmark. Weight 500, 600 for the wordmark.
Aa
Funnel Sans
Body, buttons, forms. Weight 400, 600 for buttons and labels.
Aa
IBM Plex Mono
Small uppercase labels and figures in examples. Weight 500.
Display
Funnel Display 500
46 to 76px · line 0.98
tracking -0.042em
I build sales systems that
close more deals.
Section heading
Funnel Display 500
36 to 60px · line 1.02
tracking -0.035em
How I build
Card heading
Funnel Display 500
22 to 28px · line 1.1
tracking -0.03em
Connected data
Lede
Funnel Sans 400
18 to 22px · line 1.5
#dcdce0
I listen to your team, connect your data and build the system around how you sell.
Body
Funnel Sans 400
17px · line 1.55
#dcdce0
One shared ID, so your CRM shows each customer's full lifecycle, from the first signal to the signed deal.
Small
Funnel Sans 400
15px · line 1.5
#a8a8b0
First build live in two weeks. Fixed price. No minimum term.
Label
IBM Plex Mono 500
12.5px · uppercase
tracking 0.08em · #a8a8b0
What this is
Button
Funnel Sans 600
16px · line 1
Tell me about your team
Sizes scale with the screen between the two numbers. The chrome phrase is the only gradient text, and only on the three moments in Materials.
The tools
The same steel, shaped into what the site needs. These replace every line icon on the site: button arrows, external links, list checks, FAQ toggles, replay.
Section shapes
Five more pieces of the same steel, for the header logo. When you scroll into a section, the logo melts into that section's shape, then back to hi when you stop. Each one carries about the same amount of metal as hi, so the melt looks like the steel reshaping, not growing or shrinking.
At header size, 24px
Every shape stays readable at the size of the header logo. Each is drawn from the real thing. The ingot and stack are cast bars with their ends sloped at the blade-cut angle. The rack is the mark's upright with offcuts resting on arms that tip up at the ends. The steps are one bar bent like a stair stringer, with the mark's blade cuts at both ends. Signal is three uprights under one blade cut.
Rules: one melt per section entered. Back to hi about 0.5s after scrolling stops, and never before the shape has held for 0.5s. At most one melt a second. Off for reduced motion: the logo stays hi.
heyife
Scroll inside
Top of page
Start here
The logo is hi. Scroll down slowly, then stop.
Section 1
Shape: stack
Scroll into this section and the logo melts into the stack, then back to hi when you stop.
Section 2
Shape: rack
Scroll into this section and the logo melts into the rack, then back to hi when you stop.
Section 3
Shape: signal
Scroll into this section and the logo melts into the signal, then back to hi when you stop.
Section 4
Shape: steps
Scroll into this section and the logo melts into the steps, then back to hi when you stop.
Section 5
Shape: ingot
Scroll into this section and the logo melts into the ingot, then back to hi when you stop.
End
Scroll back up and each section melts the logo again.
Small parts
The pieces between the headlines. Each one is cut from the same stock as the mark.
List marker
One set of numbers for everyone
A forecast you can trust
Offcut bullets
A small blade-cut piece replaces round dots in every list.
Included lists
The build, live in your tools
You own everything built
Forged checks
For lists of things included or promised, like the price section.
External link
LinkedIn
Out arrow
The arrow, turned to point out. Used on any link that leaves the site.
Timeline
Cut markers
Steps on a line are offcuts. The current step is bigger and full white, the rest are dimmed.
Tabs
Listen
Prove
Build
Check
Sliding bar
A blade-cut steel bar slides to the active tab and stops dead. Click the tabs.
Section divider
Blade-tip rule
Only at the start of major sections. Rows inside a section keep plain hairlines.
Where the metal moves
The melt is the signature, so it only happens in three places, plus the form when it sends. Everywhere else, things stay still or move rigidly.
FAQ toggle: click a question
Our CRM is a mess. Is that a problem?
No. Week one starts by mapping what is there and where it disagrees. Cleaning it up is often the first build.
Who owns what you build?
You do. Everything is built in your tools and handed over.
The three places
The logo, on page load
Liquid steel forms the mark, then it holds still.
Button arrows, on hover
The arrow melts into the next tool: a check, a plus.
Toggles, on open
The FAQ plus and the phone menu bars melt into a close as they open. A real change of state, so the melt means something.
Plus:
the contact form, when it sends: the arrow melts into a check.
Not here:
tabs, cards, scrolling, list markers, or every icon on the page. Those stay still or slide rigidly.
Icon and pattern
The pattern is offcuts from the stock: the same blade-cut bars, laid out like steel on a rack. Use it once on the site, quietly, behind the final call to action.
Icon 104 · 40 · 16
Pattern
On the site
Dividers end in a blade cut, list markers are small offcuts, and button arrows melt into another tool on hover.
Your team sells. I build the system around them.
Rules and reporting the team trusts
Built with you, then handed over
Tell me about your team
See the work
hover the buttons
Interaction
One hover language for the whole site: light moving over steel. Try each one.
Cards: hover
RevOps
Clean, connected data and a CRM that shows each customer's full lifecycle.
Steel plate
The border sharpens to silver at once, then one band of light sweeps slowly across. The card stays where it is, without shadows or a cursor glow.
Buttons: hover
Tell me about your team
Steal my method
Light across, arrow melts
The button stays flat while light runs across it once and the arrow melts into the next tool.
Text links: hover
Read how a build runs
Blade underline
A thin blade-cut line draws in from the left and stops dead. The section menu uses the same sliding steel bar as the tabs.
Keyboard focus: press Tab
Focus me
Silver outline
Every focusable thing gets the same 2px silver outline with a small gap. Needed for anyone using a keyboard, and it matches the steel.
On scroll
Leadership: where the number needs to come from
Reps: how they sell day to day
Your tools: CRM, product, billing
Slide and lock
Replay
Content arrives with a short 16px slide that eases into a firm stop, each item a beat after the last. It never fades slowly or melts.
Form: click send
Send
Forging, then done
While sending, a steel bar runs along the button. On success the arrow melts into a check. The one extra melt, because it is the moment someone gets in touch.
Selection
Selected text is silver, #c9d1db, with dark text.
No custom cursor
Keep the normal cursor, since custom cursors read as a gimmick.
Phones
No hover, so melts happen only on taps (FAQ, form) and the logo on load.
Reduced motion
If someone asks for less motion, every melt becomes an instant swap and the sheen is off.
Assets to make
Files the identity still needs before launch.
Favicon set
The mark at 16, 32, 48, 180 and 512px, plus favicon.ico, flat off-white on near-black.
Share image
1200 x 630 for links on LinkedIn and Slack: the mark, the headline and the steel palette.
LinkedIn banner
The big moment for a real polished-steel render of the mark, made in a 3D tool.
Profile picture
A square of the mark on near-black for LinkedIn, GitHub and anywhere else with an avatar.
Export kit
Monochrome only, with no colour version. The polished-steel render is the special version, done as material instead of colour.
heyife
On dark
Off-white on near-black.
heyife
On light
Near-black on off-white.
heyife
Transparent
One for dark backgrounds, one for light.
Profile picture
The mark centred on near-black, square and safe for circle crops.
Each comes as the mark alone and the mark with the wordmark, in SVG and PNG.
Light section
One section per page can turn light, for the moment that matters most. On this site that is the price.
Price
Fixed price, one cycle at a time.
First cycle
£0,000
Price shown on the site
Each cycle after
£0,000
Price shown on the site
The build, live in your tools
14 days of fixes after handover
A walkthrough video
You own everything built
Flat light steel
Very light silver, #e9ecf0, with grain and kept flat, because a gradient would be chrome sitting still.
Dark plates on top
Cards stay near-black with no drop shadow. Hover sharpens the border, like every card.
One per page
Use it once per page at most, with graphite hairlines and small text and forged checks in near-black.
Navigation and footer
The header and footer frame every page, so they stay quiet. Hover the logo and the links, then use the controls.
heyife
What I build
Example
How I build
Price
Questions
Tell me about your team
At the top of the page the header has no background. Once you scroll, it gets near-black and a hairline underneath.
Show scrolled
Logo
The mark melts in on load, then holds still. On hover it melts into an arrow and back.
Divider
The slash after the logo is a small piece of steel at the blade-cut angle.
Section links
Hover brightens the text. The steel bar sits only under the section you are reading, and slides as you scroll.
No progress line
The steel bar under the current section is the only reading marker.
Phone menu: tap
heyife
What I build
Example
Price
Questions
Bars melt into a close
Three blade-cut bars. Opening the menu is a real change of state, so it melts, the same rule as the FAQ.
Header CTA
Tell me about your team
Same as every button
Flat, with one sweep of light on hover.
Background
Top of page: none
Scrolled: near-black, hairline
Solid, not frosted
No frosted-glass blur. It is the generic app look and fights the steel.
Footer
Footer
heyife
LinkedIn
GitHub
Try Sift
LinkedIn and GitHub as words with the forged out arrow, matching the About section, so no third-party logos appear. Links are silver and turn off-white on hover. The logo here is still.
Materials
Chrome has one job: it is light hitting metal that is moving or important. Everything at rest stays flat.
Off-white
#f4f4f6
The mark, the tools, headlines.
Silver
#c9d1db
Hairlines, small details, the light in the sheen.
Graphite
#4a4f57
The dark band in the sheen, quiet borders.
Near-black
#0a0a0b
The ground everything sits on.
1 · At rest
Flat steel
Marks, icons, dividers and buttons are flat off-white when still.
2 · In motion
The sheen
Whenever the metal changes shape, a band of light runs across it while it is liquid, and is gone when it lands. This is the brand's signature moment.
3 · Three moments
that
close more deals.
Chrome phrases on three moments
Chrome text is one phrase inside a big headline, and only on three moments: the hero, the free kits and the final call to action. Body text and buttons stay flat.
4 · Hero renders
Real polished-steel render of the mark
made in Blender or Spline, not code
Big still moments
For the share image, LinkedIn banner and proposal covers: the mark as real polished steel. This is where "expensive blacksmith" lives. Make it in a 3D tool. Faked in code, it looks like plastic.
Never:
bevels or embossing
glossy chrome on the logo
chrome on body text or UI
drips or blobs at rest
chrome phrases beyond the three moments
For the site build
The short version to hand over.
Flat steel only.
Off-white #f4f4f6 on #0a0a0b, or #0a0a0b on light. No bevels, no glossy chrome, no gradients on the mark.
One stock.
Every mark, icon and divider uses one bar width, blade-cut ends at the same angle, and one bend.
Liquid while changing, solid at rest.
When something changes shape (a logo loading, an arrow on hover, an icon swapping), it melts: it loses its form, flows, and snaps back dead sharp. Once it lands it is always crisp steel.
Chrome is light on metal.
Only as the sheen during a melt, one chrome phrase on each of three headlines (hero, free kits, final call to action), or a real 3D render for big still moments. Palette: off-white #f4f4f6, silver #c9d1db, graphite #4a4f57, near-black #0a0a0b.
Type.
Funnel Display 500 for headings with tight tracking, Funnel Sans for body and buttons, IBM Plex Mono for small uppercase labels. Full scale in Type above and in DESIGN.md.
Shape it to the job.
Use the tool set for every arrow, check, toggle and external link, and offcuts for bullets and timeline steps, in place of a stock icon library.
Melt in three places only.
The logo on load, button arrows on hover, toggles on open (FAQ and phone menu), plus the form arrow melting into a check when it sends. Tabs slide rigidly. The pattern appears once, behind the final call to action.
One hover language.
Cards and buttons: border sharpens and one band of light sweeps across. Nothing floats or glows. Links: blade underline draws in. Header: no background at the top, solid near-black with a hairline once scrolled, steel bar under the current section. Footer: text links with the out arrow, no social icons. Light section: at most one per page, flat light steel with dark plates and no gradient. Focus: 2px silver outline on everything. Scroll: 12px slide that stops dead.
```
