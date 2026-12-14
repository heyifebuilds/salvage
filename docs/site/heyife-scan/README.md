# heyife.io/scan: security headers, security.txt and checksums

Files to add to the heyife.io Vercel project by hand. Nothing here is deployed by this repo.

| File | Where it goes | What it does |
| --- | --- | --- |
| `vercel.headers.json` | Merge its `headers` array into the site's `vercel.json` | The same headers heyife.io serves today (read from the live site on 14 Dec 2026), applied to `/scan/` too, plus download headers for the `.mcpb` and `SHA256SUMS` |
| `security.txt` | `/.well-known/security.txt` | The live file plus a `Policy:` line, to use once the Salvage repo is public |
| `checksums.sh` | Run on the laptop before each deploy | Writes `scan/SHA256SUMS` for every file under `scan/` that someone downloads, and prints the line for the page |

## Headers

heyife.io today sends: CSP with `default-src 'none'` and `frame-ancestors 'none'`, HSTS for two years with `includeSubDomains`, `X-Frame-Options: DENY`, `nosniff`, `strict-origin-when-cross-origin`, COOP `same-origin` and a Permissions-Policy that turns every feature off. The scan pages only load `/forged.js`, `/site.js`, `/scan/scan.css`, images under `/scan/img/` and Google Fonts, so the same CSP fits them with no change. `vercel.headers.json` applies the set to every path, so `/scan/`, `/scan/demo/` and `/scan/privacy/` can't drift from the home page.

For downloads it adds `Content-Type: application/octet-stream` and `Content-Disposition: attachment` on `/scan/salvage.mcpb`, and `text/plain` on `SHA256SUMS`, so a browser never tries to render either.

After deploying, check with:

```bash
curl -sI https://heyife.io/scan/ | grep -iE 'content-security|strict-transport|x-frame|permissions-policy'
curl -sI https://heyife.io/scan/salvage.mcpb | grep -iE 'content-type|content-disposition'
```

and run the Mozilla Observatory scan on `https://heyife.io/scan/`.

## Checksums

Run `sh docs/site/heyife-scan/checksums.sh /path/to/heyife-site` after copying the release `.mcpb` into `scan/`. It writes `scan/SHA256SUMS`. Put the hash on the download line too: "salvage.mcpb, version, date, size, SHA-256 …". A person checks it with `shasum -a 256 salvage.mcpb` on a Mac or `Get-FileHash salvage.mcpb` in Windows PowerShell.

The Release workflow (`.github/workflows/release.yml`) also writes `SHA256SUMS` from the CI build. Use that file once releases come from CI, so the hash on heyife.io is the hash of what GitHub built, not of a laptop build.

The `.mcpb` in the 14 Dec deploy bundle has SHA-256 `4ed46bd2f235f9055fe8a03b3255868d95484f09ccf9d00c271ea247e7bd9ac2`. It is built from code before this security pass, so replace it with a fresh build before launch.

## Not done here

- Google Fonts: every page asks fonts.googleapis.com and fonts.gstatic.com, so each visit sends the visitor's IP address to Google. The privacy page should say so, or the site can self-host the three fonts (Salvage itself already bundles them). That also lets the CSP drop both Google hosts.
- Signing the `.mcpb` (`mcpb sign`) needs a code-signing certificate, which only Michael can get.
- `security.txt` can be signed with OpenPGP (RFC 9116 recommends it). Optional.
