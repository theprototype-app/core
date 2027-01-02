// COLOUR LOOKS, one tap each: a list and one sheet of small moving pictures in the app's library (static/library/hair-looks), fetched
// when somebody asks for them. A look is only words for hairMapActions.js: what it leaves on a head is the hair map, so the scene never
// needs the list again. Lazy with the hair toolbox and an AI's hairColours.
import { objectOf } from '../water/waterActions.js';
import { FACE_LOCKS, hairOf } from './hairCore.js';
import { colourHair, partsOf } from './hairMapActions.js';

const HOME = '/library/hair-looks/';
/** a row a look, so many turns of the head in it */
export const SHEET = Object.freeze({ url: HOME + 'looks.webp', turns: 30 });
/** @typedef {{ id: string, label: string, colours: string, width?: string, row: number }} HairLook width = of its highlights, medium if not said */

/** @type {Promise<HairLook[]> | null} */
let asked = null;
/** Every look; empty when the list cannot be had now (the next call asks again) @returns {Promise<HairLook[]>} */
export function hairLooks() {
	return (asked ??= fetch(HOME + 'looks.json')
		.then((r) => (r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status))))
		.then((f) => looksIn(f))
		.catch(() => ((asked = null), [])));
}

/** the looks of a list that can be worn @param {any} file @returns {HairLook[]} */
export const looksIn = (file) => (Array.isArray(file?.looks) ? file.looks : []).map((/** @type {any} */ l, /** @type {number} */ row) => ({ ...l, row })).filter((/** @type {any} */ l) => typeof l?.id === 'string' && typeof l.label === 'string' && typeof l.colours === 'string' && !!partsOf(l.colours).parts && !partsOf(l.colours).error);

/** Can this hair wear it: a look with locks beside the face needs hair that has them. A head that wears one already keeps it.
 * @param {HairLook} look @param {any} hair the record on the head */
export const suits = (look, hair) => (hairOf(hair)?.length ?? FACE_LOCKS) >= FACE_LOCKS || !partsOf(look.colours).parts?.some((p) => p.region === 'face' || p.also === 'face');

/** Put a look on a head, instead of all colours by hand it has: one undo step. @param {string} uuid @param {HairLook} look */
export const wearLook = (uuid, look) => colourHair(uuid, partsOf(look.colours).parts, { fresh: true, width: look.width });

/** ... by its name, as an AI says it ("look mermaid") @param {string} uuid @param {string} name @returns {Promise<string>} what is wrong, '' = done */
export async function wearNamed(uuid, name) {
	const plain = (/** @type {string} */ s) => s.toLowerCase().replace(/[^a-z]+/g, '-').replace(/^-|-$/g, ''), want = plain(name), looks = await hairLooks();
	const look = looks.find((l) => l.id === want || plain(l.label) === want);
	if (!look) return looks.length ? `no look "${name.slice(0, 30)}": one of ${looks.map((l) => l.id).join(', ')}` : 'the colour looks cannot be loaded now; name parts and colours instead';
	if (!suits(look, objectOf(uuid)?.userData?.hair)) return `hair this short has no locks beside the face, which ${look.id} colours; take another look or longer hair`;
	return wearLook(uuid, look) ? '' : NO_HAIR;
}
const NO_HAIR = 'it has no hair; set hair or hairStyle first';
