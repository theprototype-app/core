// 1.92 C7: where the gizmo chips (and a press-drag's readout) sit on a coarse pointer. DOM-only placement, split out of
// gizmoOrientation.js (int 1.92 boot diet) so the play page, which reaches gizmoOrientation through Scene.svelte, does not
// carry it: its callers are GizmoOrientChip.svelte and modalTransform.js. The debug hook serves it beside the orientation
// stores (gizmoOrientationHook.js), so `__stores.gizmoOrientation.chipDock` still answers.

/**
 * 1.92 C7 (owner picture 5, 'how crowded under gizmo'): on a coarse pointer the chips (and a press-drag's readout, ruling
 * (a)) sit on ONE fixed LINE, just above the bottom bar: the same height for every selection, never on the object. The
 * line is found WITHOUT the gizmo, by walking up from the bottom edge until a band of `w` x `h` px at the screen's centre
 * shows only the viewport (no bar, Play button or toast over it; the chips' own elements do not count).
 * claude:9 ruling r5 (3 Dec): when the gizmo (`avoid`: its centre and its handles' reach, client px) is on that line, the
 * box slides SIDEWAYS on it, to the side away from the gizmo first. A box that does not fit beside the gizmo tries
 * `narrow` px (the compact pill's lock half alone: a 353 px phone has ~50 px beside a centred gizmo), `aside: 'narrow'`.
 * Past that, `keepLine` (the drag readout, ruling (a)) stays on the line on the roomier side; otherwise the box (the open
 * row, the one case the ruling allows) sits just above the gizmo's reach (else just below it, clear of the chrome).
 * @param {number} w @param {number} h @param {{x: number, y: number, reach: number} | null} [avoid]
 * @param {{narrow?: number, keepLine?: boolean}} [opts]
 * @returns {{x: number, y: number, aside: '' | 'side' | 'narrow' | 'over' | 'tight'} | null} the box's centre, or null
 */
export function chipDock(w, h, avoid = null, opts = {}) {
	if (typeof document === 'undefined') return null;
	const own = '#gizmo-axis-chips, #gizmo-orient-chip, #gizmo-lock-pill, #gizmo-chip-pill, #modal-transform-line';
	/** @param {number} x @param {number} y */
	const at = (x, y) => {
		const top = document.elementFromPoint(x, y);
		return !top || top.tagName === 'CANVAS' || !!top.closest(own);
	};
	/** is the bw x h box centred at (cx, cy) free of chrome? @param {number} cx @param {number} cy @param {number} bw */
	const free = (cx, cy, bw) =>
		[cx - bw / 2 + 6, cx, cx + bw / 2 - 6].every((x) => at(x, cy - h / 2 + 2) && at(x, cy) && at(x, cy + h / 2 - 2));
	// the screen's centre; only when no line is free there (a panel over that side) the box goes to an edge
	const xs = [...new Set([innerWidth / 2, w / 2 + 4, innerWidth - w / 2 - 4].map(Math.round))];
	let mid = innerWidth / 2;
	let y = null;
	// the centre's line first (the edges sit beside the bar, lower: never prefer them)
	line: for (const cx of xs)
		for (let bottom = innerHeight - 4; bottom - h > innerHeight * 0.4; bottom -= 8) {
			const cy = Math.round(bottom - 4 - h / 2);
			if (free(cx, cy, w)) {
				y = cy;
				mid = cx;
				break line;
			}
		}
	if (y == null) return null;
	const g = avoid;
	if (!g || !(y + h / 2 > g.y - g.reach && y - h / 2 < g.y + g.reach && mid + w / 2 > g.x - g.reach && mid - w / 2 < g.x + g.reach))
		return { x: Math.round(mid), y, aside: '' };
	/** a spot beside the gizmo on the line for a bw-wide box @param {number} bw */
	const beside = (bw) => {
		const left = g.x - g.reach - 6 - bw / 2;
		const right = g.x + g.reach + 6 + bw / 2;
		for (const x of g.x >= mid ? [left, right] : [right, left])
			if (x - bw / 2 >= 4 && x + bw / 2 <= innerWidth - 4 && free(x, /** @type {number} */ (y), bw)) return Math.round(x);
		return null;
	};
	const side = beside(w);
	if (side != null) return { x: side, y, aside: 'side' };
	const thin = opts.narrow ? beside(opts.narrow) : null;
	if (thin != null) return { x: thin, y, aside: 'narrow' };
	const x = Math.round(Math.min(Math.max(mid, w / 2 + 4), innerWidth - w / 2 - 4));
	if (opts.keepLine) {
		const roomy = g.x >= mid ? w / 2 + 4 : innerWidth - w / 2 - 4;
		return { x: Math.round(roomy), y, aside: 'tight' };
	}
	const over = g.y - g.reach - 6 - h / 2;
	const under = g.y + g.reach + 6 + h / 2;
	for (const ox of [...new Set([x, ...xs])]) {
		if (over - h / 2 > 56 && free(ox, over, w)) return { x: ox, y: Math.round(over), aside: 'over' };
		if (under + h / 2 <= innerHeight - 4 && free(ox, under, w)) return { x: ox, y: Math.round(under), aside: 'over' };
	}
	return null;
}
