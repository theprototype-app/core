// WORLD SOUNDS: how the settings of a thing and of the scene change one step or hit. Pure, so a unit test asks it (runtime.js plays it).
import { cleanTag, versionOf } from './surfaces.js';

/** a thing nobody has set anything on @type {import('./surfaces.js').Tuning} */
export const PLAIN = Object.freeze({ version: '', steps: '', hits: '', volume: 1, pitch: 0, soft: 0 });

/** @param {import('./kit.js').WorldSound} raw @param {import('./surfaces.js').Tuning} tuning @param {any} set play.soundSet
 * @returns {{sound: import('./kit.js').WorldSound & {version: string}, file: string} | null} file = the own sound's hash or ''; null = not heard */
export function tuned(raw, tuning, set) {
	if (!raw.surface || raw.surface === 'silent' || tuning.volume <= 0) return null;
	return {
		sound: { ...raw, version: versionOf(raw.surface, tuning.version, set), soft: tuning.soft, level: (raw.level ?? 1) * tuning.volume, pitch: (raw.pitch ?? 1) * Math.pow(2, tuning.pitch / 12) },
		file: raw.kind === 'hit' ? tuning.hits : tuning.steps
	};
}

/** may this walker be heard? The scene can leave out a kind of walker, a walking thing itself or its group can say no.
 * @param {string} who 'player' (this device's), 'player:<name>' or a thing's uuid @param {any} root the walking thing, null = this player @param {any} set play.soundSet */
export function stepHeard(who, root, set) {
	const kind = who === 'player' ? 'self' : who.startsWith('player:') ? 'players' : 'creatures';
	if (set?.quiet?.includes(kind)) return false;
	for (let o = root; o; o = o.parent) if (cleanTag(o.userData?.surface)?.walks === false) return false;
	return true;
}
