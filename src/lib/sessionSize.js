import { cleanLabel } from './shareDownload.js'; // a leaf too: the name as plain text

// 141.2 (a LEAF: only leaves below it, so the unit layer can run it). The size gate every session save goes through.

/** the 50 MB a whole scene file may weigh (sharedGeometry.js sizes its expansion cap against the same number) */
export const MAX_SESSION_BYTES = 50 * 1024 * 1024;

/** the one toast every save path shows for a scene past the size limit */
export const TOO_LARGE_TOAST = 'Scene is too large to save as a session (>50 MB)';

/**
 * True when a session payload is too large to save. A scene far past the cap does not stringify at all: V8 throws
 * `RangeError: Invalid string length` once the JSON passes its string limit (~512 MB), and that used to escape
 * `persistSession` as an exception instead of the too-large toast. Too long to measure IS too large. Anything else
 * (a cycle, a BigInt) is a different fault and still throws.
 * @param {any} payload @returns {boolean}
 */
export function sessionTooLarge(payload) {
	try {
		return JSON.stringify(payload).length > MAX_SESSION_BYTES;
	} catch (e) {
		if (e instanceof RangeError) return true;
		throw e;
	}
}

/** the toast of a scene or project FILE that is too long to write (nothing was downloaded, nothing changed) */
export const TOO_BIG_TO_WRITE_TEXT =
	'the scene is too big for one file. Your scene is still open and nothing in it changed. Remove or simplify the heaviest models and pictures, then save again';

/**
 * True for the engine's own "too big" errors while a file is written (text or a buffer past its limit; Firefox
 * words it as an InternalError), and for the browser store's refusal of one large value. A stack overflow is a RangeError as well and is a different fault.
 * @param {any} error @returns {boolean}
 */
export function isTooBigToWrite(error) {
	const text = String(error?.message ?? '');
	if (error instanceof RangeError) return !/call stack/i.test(text);
	if (/value (is|are) too (large|big)/i.test(text)) return true;
	return error?.name === 'InternalError' && /allocation size overflow/i.test(text);
}

/**
 * What a person reads when a scene file could not be read. Only a size refusal gives its reason: any other raw error
 * stays in the console.
 * @param {string} name @param {any} error @returns {string}
 */
export function cannotOpenText(name, error) {
	const why = error?.expandsPastUses
		? 'it repeats its pictures more than ' + error.expandsPastUses + ' times, which is over the limit'
		: error?.expandsPastMb
			? 'its ' + (error.expandsWhat === 'pictures' ? 'pictures' : 'models') + ' take more than ' + error.expandsPastMb + ' MB when it is opened, which is over the limit'
			: isTooBigToWrite(error)
				? 'it is too big for this browser'
				: 'it is damaged or not a scene file';
	return '"' + (cleanLabel(name, 80) || 'The file') + '" was not opened: ' + why + '. Your scene did not change.';
}

/** What a person reads when a scene file was read and then failed while it was put on screen. @param {string} name @param {any} error */
export function stoppedOpeningText(name, error) {
	return '"' + (cleanLabel(name, 80) || 'The file') + '" could not be opened completely' + (isTooBigToWrite(error) ? ': it is too big for this browser' : '') + '. The file itself did not change. If your previous scene is gone, look for "Backup before" in Sessions.';
}

/**
 * The note for a scene file that is written and opens, and is over what peers, publishing and the gallery take.
 * '' when it fits.
 * @param {number} bytes @param {number} max @returns {string}
 */
export function overShareLimitNote(bytes, max) {
	if (!(bytes > max)) return '';
	const mb = (/** @type {number} */ n) => Math.round(n / 1048576) + ' MB';
	return 'This scene file is ' + mb(bytes) + '. It opens on this device, but files over ' + mb(max) + ' cannot be sent to peers or published.';
}
