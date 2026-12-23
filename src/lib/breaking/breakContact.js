// What met what in one physics step, and may have broken it. physics.js asks while it reports contacts (colliders cannot
// change then) and says when the step is done. Lazy with the rest: a scene without breakables never loads it.
import { contact, isBreakable } from './breakRuntime.js';

/** @type {any[]} */
let pending = [];

/**
 * @param {any} entry a dynamic body {object, body, preV} @param {any} hit what it met {uuid, sensor, entry} or null = the ground
 * @param {() => number} closing how fast they met @param {() => number[] | null} place where, in the world
 */
export function met(entry, hit, closing, place) {
	if (!entry.preV || hit?.sensor || pending.length >= 64) return;
	const target = hit && hit.uuid !== entry.object.uuid && isBreakable(hit.uuid);
	const self = isBreakable(entry.object.uuid);
	if (!target && !self) return;
	const speed = closing();
	if (speed < 0.8) return;
	const { x, y, z } = entry.preV;
	const row = { speed, at: place(), v: [x, y, z] };
	// (two dynamic bodies each come through here once: each asks for the other)
	if (target) pending.push({ ...row, uuid: hit.uuid, other: entry.object.uuid, mass: entry.body.mass(), dynamic: hit.entry?.mode === 'dynamic', by: entry });
	if (self && hit?.entry?.mode !== 'dynamic') pending.push({ ...row, uuid: entry.object.uuid, other: hit?.uuid ?? '', mass: 1, dynamic: true, by: null });
}

/** the step is done */
export function stepped() {
	if (!pending.length) return;
	const list = pending;
	pending = [];
	for (const { by, ...c } of list) {
		let keeps = 0;
		try {
			keeps = contact(c);
		} catch (e) {
			// one thing that cannot be broken (its mesh changed under it) must not stop the run for all
			console.warn('[break] contact skipped', e);
		}
		// it went through: the step had it bounce off a wall that is no longer there
		if (keeps && by?.body.isValid()) by.body.setLinvel({ x: c.v[0] * keeps, y: c.v[1] * keeps, z: c.v[2] * keeps }, true);
	}
}
