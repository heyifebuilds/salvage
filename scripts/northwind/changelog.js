// Northwind's CHANGELOG.md: 24 dated items (Keep a Changelog style). SSO ships D0-150, Xero sync
// D0-100, Public API D0-30, matching the features Quick setup is given. Pasted in v2.

import { addDays } from '../../server/util/dates.js';

const ITEMS = [
  [700, 'Multi-currency invoices'], [660, 'Bulk edit for ledger entries'], [620, 'Audit trail export'], [580, 'Faster month-end close'],
  [540, 'Custom report builder'], [500, 'Approval workflows'], [460, 'Mobile receipts capture'], [420, 'Role-based permissions'],
  [380, 'Bank feed for Starling'], [340, 'Scheduled reports by email'], [300, 'Dark mode'], [260, 'VAT return preview'],
  [220, 'Budget vs actual dashboard'], [180, 'Slack alerts for overdue invoices'], [150, 'SSO (single sign-on) with Okta, Google and Microsoft'],
  [130, 'Recurring journal templates'], [100, 'Xero sync: two-way contacts and invoices'], [80, 'Faster search'], [60, 'Department tags'],
  [45, 'CSV import mapping'], [30, 'Public API (v1) with personal keys'], [20, 'Saved filters'], [10, 'Improved PDF layout'], [3, 'Bug fixes'],
];

/** @param {import('./plan.js').Plan} plan */
export function changelogMarkdown(plan) {
  const lines = ['# Changelog', '', 'All notable changes to Northwind Ledger.', ''];
  const sorted = [...ITEMS].sort((a, b) => Number(a[0]) - Number(b[0]));
  sorted.forEach(([ago, title], i) => {
    lines.push(`## [${3 + Math.floor((ITEMS.length - 1 - i) / 6)}.${(ITEMS.length - 1 - i) % 6}.0] - ${addDays(plan.d0, -Number(ago))}`, '', `- ${title}`, '');
  });
  return lines.join('\n');
}
