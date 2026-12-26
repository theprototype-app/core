// A PHONE'S FINE CURLS OR LONG HAIR SEEN FROM NEAR, as the quality governor needs to know of them. A leaf: hairStrands.js (lazy) says
// they are drawn, qualityGovernor.js (at boot) says whether it can still lower the picture for them. Local, never saved or sent.

/** the head's height, of the picture's, from which it is near, and under which it is not any more */
export const NEAR_FROM = 0.35;
export const NEAR_UNTIL = 0.25;
/** a head looked away from for this long has left, ms */
export const GONE_AFTER = 3000;
/** what the governor said counts for this long, ms (it decides every 250) */
const SAID_FOR = 2000;

export function createCloseHair() {
	let [near, fine, seenAt, canAt, loweredAt] = [false, false, -Infinity, -Infinity, -Infinity];
	return {
		/** @param {number} now ms @param {number} share the head's height, of the picture's @param {boolean} isFine is it drawn fine by now */
		seen(now, share, isFine) {
			if (now - seenAt > GONE_AFTER) near = false;
			if (share < (near ? NEAR_UNTIL : NEAR_FROM)) return; // too small: it leaves once this lasted
			[near, fine, seenAt] = [true, isFine, now];
		},
		/** 'fine' = near and fine, 'near' = near, but as usual, '' = none @param {number} now @returns {'fine' | 'near' | ''} */
		state: (now) => (!near || now - seenAt > GONE_AFTER ? '' : fine ? 'fine' : 'near'),
		/** the governor: a lower picture is still to be had @param {number} now @param {boolean} can */
		canLower: (now, can) => void (canAt = can ? now : -Infinity),
		/** the governor lowered the picture for this hair @param {number} now */
		lowered: (now) => void ([loweredAt, canAt] = [now, -Infinity]),
		/** what fineWatch asks: may the picture still give way, and did it just now @param {number} now */
		picture: (now) => ({ canGive: now - canAt < SAID_FOR, gave: now - loweredAt < SAID_FOR })
	};
}

/** this screen's */
export const closeHair = createCloseHair();
