// Get help (Spec: Get help, 14 Dec). Salvage sends nothing, to heyife or anyone else. The screen
// is one fixed link to the heyife.io brief form: no query string, no scan code, no prefilled text.
// The founder opens it in their own browser and writes in their own words. This module reads no
// database and takes no arguments, so nothing about a scan can get into the link.

/** The one address Get help opens. Never built from anything else. */
export const GET_HELP_URL = 'https://heyife.io/#start';

/** Get help screen copy (Spec: Get help screen copy), word for word. */
export const GET_HELP = Object.freeze({
  label: 'Get help',
  headline: 'Want help fixing these?',
  lead: "Salvage sends nothing to anyone, me included. If you'd like help, tell me what it found in your own words.",
  button: 'Talk to Michael',
  url: GET_HELP_URL,
  small: 'Your scan stays on this machine.',
  after: 'Michael replies within 24 hours on working days.',
});
