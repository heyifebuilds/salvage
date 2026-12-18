# docs/site: Salvage copy for heyife.io

Copy only. Nothing here is published, and nothing in this folder is the live site.

The live pages at heyife.io/salvage/ are written by hand in the heyife site repo (its `salvage/` folder is the source of truth). Nothing generates them from this folder. Keep this copy in step with them as reference, and keep its checks green.

| File | What it is |
| --- | --- |
| `install-guide.md` | The end-user install guide, for heyife.io/salvage/install and the "How to install" link |
| `scan-page.md` | The kit card for the heyife.io home page, the heyife.io/salvage page, the demo report banner and a draft privacy note |

Build step 9 (Build brief) turns these into the real pages. No lawyer review is needed for launch (see the legal research in the private salvage-internal repo).

## M1 and v2 in one file

Both files hold two versions: the founder-test build (M1, read-only, Pipedrive only) and the release (v2, Stripe and follow-up tasks).

- Text between `<!-- v2 -->` and `<!-- /v2 -->` is release only.
- Text between `<!-- m1 -->` and `<!-- /m1 -->` is founder-test only.
- Everything else is both.

`node scripts/check-site-copy.js --write-renders /tmp/site` writes each file's M1 and v2 version to read on its own.

## Checks

`node scripts/check-site-copy.js` fails on the list below. `test/site-copy.test.js` runs it, so `npm test` (and CI) catch drift.

- unbalanced or nested release markers
- en or em dashes, dollar amounts, common US spellings
- an old product name (Revenue Leak Scan, Leak Scan)
- "double-click" to install (not in Claude's help pages, see below)
- any claim that Salvage writes notes
- a CDN or Google Fonts link
- any £ figure that isn't in `docs/spec.md` or the plan (private salvage-internal repo)
- a v2 feature left in the M1 version, or "read-only" wording left in the v2 version

## Where each claim comes from

Every feature claim is from the Spec or Plan, or from the code on PR 1 and PR 2. Outside facts were checked on 14 Dec 2026:

| Claim | Source |
| --- | --- |
| Install path (desktop app only): Settings, Desktop app, Extensions, drag the .mcpb onto the page, Install, confirm. Extensions is hidden when the organisation turns extensions off | claude.com/docs/connectors/custom/add-unlisted, and Mikes' macOS screenshot (14 Dec) |
| Pipedrive token: Settings, Personal preferences, API; missing tab means the permission set lacks API | support.pipedrive.com, "How can I find my personal API key?" |
| Stripe: Create secret key, custom permissions, Read or None per resource, 2-step check, `rk_live_`, shown once | docs.stripe.com/keys/restricted-api-keys |
| Data folder default `~/Salvage`, extension name "Salvage by heyife", file `salvage.mcpb`, npm `@heyife/salvage` | `manifest.json`, `package.json`, `scripts/pack-mcpb.js` |

## Before any of this goes live

These are true in the copy but not yet in the world:

- [ ] Step 0 passes on a Free Claude account, Mac and Windows. If it fails, the page leads with the demo report and npx (Build brief, step 0 ASK).
- [ ] The repo is public, so "Source on GitHub" and "the code is open to check" hold. It is private today.
- [ ] `@heyife/salvage` is on npm. `package.json` is ready to publish (`"private": false`). Pin the version in the npx line.
- [ ] Signed `.mcpb`, with version, date, size and SHA-256 on the page.
- [ ] Static demo report built from the shipped demo database. Fill the demo number and line 3 from it.
- [ ] One privacy page on heyife.io with an app section and a full enquiries section (Article 13 list and complaints route, see the legal research in the private salvage-internal repo).
- [ ] Terms page, the £ disclaimer next to the figure and in the README, "Not affiliated with Pipedrive or Stripe", plain-text brand names, no logos.
- [ ] Stripe key setup copy matches Stripe's current flow ("Create secret key", then choose permissions).
- [ ] Legal name, privacy address and security contact filled. `/.well-known/security.txt` live.
- [ ] `manifest.json` `privacy_policies` adds Stripe's policy when the Stripe key field arrives (v2). PR 1 already lists heyife's (heyife.io/salvage/privacy, which /scan/privacy redirects to) and Pipedrive's, so that page must be live before the .mcpb ships.
- [ ] ICO fee self-assessment run and the result kept (probably exempt).
- [ ] PR 2 merged: it holds the sync until the next day after a spent daily budget, which the copy relies on ("run the scan again tomorrow").

## Doc problems found while writing this

Each needs Michael's yes before the Spec changes. The copy already follows the proposed fix.

1. **"This app only reads with it" stops being true in v2.** Key setup says it word for word, but from v2 the same token adds tasks. Proposed v2 line: "Salvage reads with it, and adds a follow-up task only after you say yes. The code is open to check." M1 keeps the old line.
2. **Install steps have moved.** Resolved 14 Dec: desktop app, Settings, Desktop app, Extensions, drag the file in, Install. Spec and guide updated.
3. **Old names in words users see.** Spec still says "run my leak scan", a "Leak scan" activity type and "[Leak scan]" prefix, `leak-scan-weekly.ics`, and naming the Stripe key "Revenue Leak Scan". The copy uses "Run my Salvage scan", "Salvage" and "[Salvage]". The page moved to heyife.io/salvage on 18 Dec; heyife.io/scan and everything under it redirect there. The Spec still says /scan and needs updating.
4. **Delete all data has no M1 home.** The M1 gate needs the Delete row to pass, but Delete all data sits on the Settings screen, which is v2. Proposed: a "Delete all data" link in the M1 dashboard footer. The guide only says "In the Salvage dashboard".
5. **Notes: settled 14 Dec, tasks only, never notes.** No separate deal note, not even as an off-by-default setting. Parts of the Spec still say deal notes are on or off by default, and that Delete offers "the notes and tasks it wrote"; those lines need updating. The copy says tasks only.
6. **Which CRMs next.** The Plan says "Pipedrive now, Attio and Close next". Since then you've also named HubSpot. The copy says "Pipedrive now, more CRMs later" until that is settled.
