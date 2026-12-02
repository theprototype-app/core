// A link that came from a file or from another participant is shown as a link only when it is a plain https URL
// (the CC0 credit link's rule). Anything else stays text. A LEAF: imports nothing.

const HTTPS = /^https:\/\/[^\s"'<>\\]+$/i;

/**
 * The URL when it is a plain https link, else ''.
 * @param {any} value @param {number} [max] longest accepted length
 * @returns {string}
 */
export function httpsUrl(value, max = 400) {
	if (typeof value !== 'string') return '';
	const v = value.trim();
	return v.length <= max && HTTPS.test(v) ? v : '';
}
