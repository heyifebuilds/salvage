# Security

## Reporting a problem

Please report security problems privately, not in a public issue. Email hello@heyife.io (also in [heyife.io/.well-known/security.txt](https://heyife.io/.well-known/security.txt)). Or use GitHub's private reporting: the **Security** tab, then **Report a vulnerability**. You will get a reply within a week.

Include what you found, how to reproduce it, and what it could let someone do. Please give a reasonable time to fix it before you make it public.

## What Salvage promises, and how it keeps them

- **Nothing leaves your machine except calls to your CRM.** The only network code is the Pipedrive client and one read-only client for HubSpot, Attio and Close, each with a fixed address and an allowlist of read routes. Both refuse redirects so your key can't be carried to another host. When Stripe arrives (v2) its client will be GET only. No analytics, no telemetry, no update check. Get help is one fixed heyife.io link with nothing about your scan in it.
- **Your keys stay in the keychain.** Claude Desktop keeps your CRM key in the OS keychain and passes it to Salvage at start. It is never written to the database, settings, logs or the dashboard. Every log line is run through a redact step that masks anything shaped like a token or a Stripe key.
- **Logs hold ids, counts, timings and error codes.** Never names, emails or CRM text. A value can't start a new log line.
- **The dashboard is yours only.** It listens on 127.0.0.1 on a random port and answers only to that exact host, which stops DNS rebinding. The link from Claude works once, within 15 minutes, and is swapped for an HttpOnly, SameSite=Strict cookie that lasts 12 hours. Every POST must come from the dashboard's own origin. Every response carries a strict Content-Security-Policy and no CORS headers. CRM text is shown as text, never as HTML.
- **CRM text is treated as data, not instructions.** Notes, names and lost reasons reach Claude only inside an `untrusted_text` field. Before they leave Salvage, characters a reader can't see (zero-width, bidi, hidden tag characters) are removed and each piece is capped: 500 characters for a field, 2,000 for a note, 64 KB for a whole result. The HTML stripper runs in linear time, so a hostile note can't stall the app.
- **Only you can approve a write.** There is no approve tool for Claude. A follow-up reaches Pipedrive only after your click in the dashboard, with that item's one-time code. What is sent must match the preview byte for byte, and if the deal changed in Pipedrive while you were looking, nothing is sent and the item asks you to check again.
- **One kind of write, and it can be undone.** The write client knows four calls: create a task, read one task, list a deal's tasks, and delete a task the ledger shows Salvage made. Anything else is refused before the network. Caps: one per click, 3 due per rep a day, 15 open per rep, 60 writes a day, and a stop when Pipedrive's daily allowance reads under 50 or can't be read. After a timeout Salvage looks for its own task before it ever sends again, and only accepts a task whose deal, owner, subject and type match what it sent.
- **Opt-outs win.** "Stop emailing", "unsubscribe" and similar phrases in any note, lost reason, activity subject or activity note hold the deal, including text a rep added to a task Salvage wrote.
- **Text written into Pipedrive is escaped.** A fixed template, every value HTML-escaped, invisible characters removed, and any link, email address or phone number that isn't already on the deal blocks one-click approval.
- **Files are private and never written through a link.** The data folder is 0700 and the files in it 0600 on Mac and Linux. Salvage refuses to open its database through a symbolic link, and never writes its temporary file through one.
- **CSV files can't run formulas.** The ledger CSV puts a ' before any cell a spreadsheet would run.
- **Delete all data offers the ledger first.** The ledger is the only list of tasks Salvage added in Pipedrive, so you save it before it goes.
- **You choose when it changes.** Install lines pin a version. Each release is built by GitHub Actions in a job that can't publish, with `npm ci --ignore-scripts`. A second job stages it on npm with provenance, so npm shows the commit it came from. It goes live only when the maintainer approves it with two-step sign-in, and the `.mcpb` goes on a draft GitHub release with SHA-256 checksums. Actions are pinned by commit, and Dependabot proposes updates weekly.

## What a local tool can't fix

These are true of any tool that runs as you on your own computer. Salvage says so plainly rather than pretend otherwise.

- **Other programs running as you.** Salvage has no sandbox: it runs with your permissions, like any app you install. A program already running as you can read the data folder, and a browser sends the dashboard cookie to every 127.0.0.1 port, so a hostile local web server could use it while the session lasts. The dashboard's Host and Origin checks stop web pages, not programs. Keep your computer free of software you don't trust.
- **The Pipedrive token can do anything you can do.** Pipedrive has no read-only personal token. Salvage only reads with it and writes tasks after your yes, and the code is open to check, but the token itself is not limited. Revoke it in Pipedrive when you stop using Salvage.
- **Claude sees what the tools return.** Trimmed, cleaned and capped, but it goes to your own Claude account under your plan. Salvage can't stop Claude using other connectors you have.
- **Pipedrive's own daily allowance header.** If Pipedrive stops sending `x-daily-requests-left`, Salvage still stops at its own 60 writes a day, but can't see how much of Pipedrive's allowance your other tools have used.
- **The ledger is a table in a file on your machine.** Salvage has no code that edits or deletes ledger rows, but anything that can write the file could.
- **Unsigned builds.** Until the `.mcpb` is signed with a code-signing certificate, check its SHA-256 against heyife.io before you install.

## What to keep safe yourself

- The data folder holds a copy of your CRM. Keep it out of folders that sync to the cloud (Salvage warns if it is in iCloud, OneDrive, Dropbox or Google Drive), and use Delete all data when you are done.
- Pin the version, and read the changelog before you change it.
- Check the `.mcpb` checksum on heyife.io/salvage before installing.

## Supported versions

The latest release gets fixes. Older versions do not, so when a fix lands, the changelog says so and you move your pin.
