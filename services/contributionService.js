/**
 * Jivdaya Vatsalya Dham CRM — Caller Contribution Helper
 * Utilities for parsing, summing, and formatting voluntary treatment donations.
 */

/**
 * Extracts numeric monetary amount from a voluntary contribution string.
 * Handles: "5000", "₹1,000", "500 INR", "Rs. 2500 received", "0", "None", null, undefined.
 * @param {string|number} val 
 * @returns {number} Numeric contribution in INR (0 if none)
 */
function parseContributionAmount(val) {
    if (val === null || val === undefined) return 0;
    if (typeof val === 'number') return isNaN(val) ? 0 : Math.max(0, val);
    const str = String(val).trim();
    if (!str || str.toLowerCase() === 'none' || str.toLowerCase() === 'no' || str.toLowerCase() === '–') return 0;

    // Remove commas from numbers like 1,000 or 10,000
    const cleaned = str.replace(/,/g, '');
    const match = cleaned.match(/(\d+(?:\.\d+)?)/);
    if (match) {
        const num = parseFloat(match[1]);
        return isNaN(num) ? 0 : Math.max(0, num);
    }
    return 0;
}

/**
 * Formats a numeric contribution amount into Indian Rupee currency format (e.g. ₹5,000).
 * @param {number} amount 
 * @returns {string} Formatted INR currency string
 */
function formatCurrencyINR(amount) {
    const num = Math.round((Number(amount) || 0) * 100) / 100;
    return '₹' + num.toLocaleString('en-IN');
}

module.exports = {
    parseContributionAmount,
    formatCurrencyINR
};
