// £ in words for billing labels: "£2,000". Whole pounds, British style.
/** @param {number} amount */
export const gbpWords = (amount) => `£${Math.round(amount).toLocaleString('en-GB')}`;
