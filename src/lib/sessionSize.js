// 141.2 (a LEAF: imports nothing, so the unit layer can run it). The size gate every session save goes through.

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
