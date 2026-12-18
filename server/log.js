// Logs go to stderr only: stdout carries MCP messages.
// Log ids, counts, timings and error codes. Never names, emails or CRM text.
// A redact step masks anything shaped like a key or token in every line, and line breaks can't
// start a fake log line (Spec: Security, Keys; Security pass, 14 Dec).

/** Stripe keys, 40-hex Pipedrive tokens, and long runs that look like a secret. */
const SECRET = [
  /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]+/g,
  /\b[a-f0-9]{32,}\b/gi,
  // Close API keys (api_<id>.<secret>) and HubSpot private app tokens (pat-...).
  /\bapi_[A-Za-z0-9]{10,}\.[A-Za-z0-9]{10,}\b/g,
  /\bpat-[a-z0-9]{2,4}-[A-Za-z0-9-]{20,}\b/g,
  /\b[A-Za-z0-9_-]{40,}\b/g,
];

/** @param {unknown} v */
export function redact(v) {
  let s = String(v).replace(/[\r\n]+/g, ' ');
  for (const r of SECRET) s = s.replace(r, '[redacted]');
  return s;
}

/**
 * @param {string} event
 * @param {Record<string, string | number | boolean>} [fields]
 */
export function log(event, fields = {}) {
  const parts = Object.entries(fields).map(([k, v]) => `${k}=${redact(v)}`);
  process.stderr.write(`[salvage] ${redact(event)}${parts.length ? ' ' + parts.join(' ') : ''}\n`);
}
