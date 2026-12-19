// gizmo-hold-axis (owner pick 19 Dec, option B): a still hold on ONE axis handle (a move arrow, a rotate ring, a resize
// handle) opens that axis's menu; the centre keeps the gizmo menu. Pure: no stores, no DOM (unit `gizmoAxisHold`).

/** a hold is still while the pointer stays within this many px of the press */
export const HOLD_SLOP = 8;
/** and fires after this long */
export const HOLD_MS = 500;

/**
 * What a hold that has run its time opens. 'centre' = the gizmo menu (a press near the gizmo's middle);
 * 'axis' = the held handle's axis menu; null = nothing (the press moved, or is no single-axis handle's).
 * @param {{centre: boolean, moved: boolean, dragging: boolean, axis?: string | null, inert?: boolean}} p
 *  centre: the press was near the gizmo's middle; moved: past the slop, or the object's pose changed (a drag);
 *  dragging + axis: the gizmo's handle drag that the press began; inert: a handle the lock rules out
 * @returns {'centre' | 'axis' | null}
 */
export function holdOpens(p) {
	if (p.moved) return null;
	if (p.centre) return 'centre';
	return p.dragging && !p.inert && typeof p.axis === 'string' && /^[XYZ]$/.test(p.axis) ? 'axis' : null;
}

/** the free axes a chips lock leaves ('X'..'XZ'; null = all three) @param {string | null | undefined} lock */
export function freeAxes(lock) {
	return new Set(lock ? lock.split('') : ['X', 'Y', 'Z']);
}

/** a set of free axes as a chips lock (null = all free, '' = none, which is no lock the chips can show)
 * @param {Set<string>} free @returns {string | null} */
function lockOf(free) {
	if (free.size === 3) return null;
	const s = ['X', 'Y', 'Z'].filter((a) => free.has(a)).join('');
	// the chips name the planes XY, YZ, XZ
	return s;
}

/** is `axis` locked out (a drag along it does nothing) under this chips lock? @param {string | null | undefined} lock @param {string} axis */
export function axisLockedOut(lock, axis) {
	return !!lock && !freeAxes(lock).has(axis);
}

/**
 * 'Lock X' on the chips' lock model: the drag keeps to the OTHER free axes. Locking the only free axis leaves the other two
 * (the person asked for X to stay put). @param {string | null | undefined} lock @param {string} axis @returns {string | null}
 */
export function lockAxis(lock, axis) {
	const free = freeAxes(lock);
	free.delete(axis);
	if (!free.size) return lockOf(new Set(['X', 'Y', 'Z'].filter((a) => a !== axis)));
	return lockOf(free);
}

/** 'Unlock X': X is free again, the rest of the lock stays @param {string | null | undefined} lock @param {string} axis */
export function unlockAxis(lock, axis) {
	const free = freeAxes(lock);
	free.add(axis);
	return lockOf(free);
}

/** what the gizmo mode edits on the axis, and how @param {string} mode */
export function axisUnit(mode) {
	if (mode === 'rotate') return { what: 'rotation', unit: 'degrees', rest: 0 };
	if (mode === 'scale') return { what: 'scale', unit: 'factor', rest: 1 };
	return { what: 'position', unit: 'm', rest: 0 };
}

/** round to a step (0 or less = as is) @param {number} v @param {number} step */
export function snapTo(v, step) {
	if (!(step > 0)) return v;
	const r = Math.round(v / step) * step;
	// 0.1 * 3 = 0.30000000000000004: keep the step's own decimals
	const d = Math.max(0, Math.min(10, Math.ceil(-Math.log10(step)) + 2));
	return Number(r.toFixed(d));
}

/** the axis menu's labels for a mode (the rows' order) @param {string} mode @param {string} axis */
export function axisMenuLabels(mode, axis) {
	const { rest } = axisUnit(mode);
	return ['Type ' + axis + ' value…', 'Snap ' + axis + ' to grid', 'Reset ' + axis + ' to ' + rest, 'Lock ' + axis, 'Gizmo menu'];
}
