// CSV that Salvage writes. A cell a spreadsheet would run as a formula (starting = + - @, tab or
// carriage return) gets a ' in front, so CRM text can't become a live formula when the founder
// opens the file (Security pass, 14 Dec; OWASP CSV injection).

/** @param {unknown} v */
export function csvCell(v) {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** @param {unknown[][]} rows */
export function toCsv(rows) {
  return `${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
}
