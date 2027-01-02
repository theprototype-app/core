// THE TABLET, one of the menu styles: where the items of the one list (menuList.js) stand on it. Plain numbers and
// lists only, no drawing (VRMenuTablet.svelte draws it) and no item of its own but "More" (the next part of a long page).
import { writable } from 'svelte/store';

/** the tablet in metres: pages at the side, the quick jobs on top, the shown page's items as a grid */
export const TABLET = {
	W: 0.33,
	H: 0.25,
	SIDE_W: 0.074,
	SIDE: { x: 0.005, y: 0.008, w: 0.064, h: 0.033, step: 0.045, max: 5 },
	TOP: { x: 0.084, y: 0.008, w: 0.049, h: 0.029, step: 0.063, max: 3 },
	OUT: { x: 0.285, y: 0.008, w: 0.037, h: 0.029 },
	TITLE_Y: 0.054,
	GRID: { x: 0.084, y: 0.07, w: 0.07, h: 0.033, stepX: 0.084, stepY: 0.045, cols: 3, rows: 4 },
	WORDS: 0.0105,
	/** the smallest words: 0.88 degrees at the hand distance of 0.42 m (6.45 mm) */
	WORDS_MIN: 0.0065
};
/** a page that is always kept at the side when the list has it: the way out of VR and to the microphone */
export const TABLET_KEEP = 'nav:settings';
/** the quick jobs that are always on top, when the list has them */
export const TABLET_TOP = ['undo', 'redo', 'obj:duplicate'];
/** the id of the tablet's own "More" button */
export const TABLET_MORE = 'tablet:more';
/** which part of a long page is shown (bumped by More, back to 0 when the page changes) */
export const tabletPart = writable(0);

/**
 * @typedef {import('./menuList.js').MenuItem} MenuItem
 * @typedef {{page: string, title: string, out: {id: string, words: string, icon: string}, items: MenuItem[]}} Page
 */

/**
 * What stands where on the tablet now.
 * @param {(page: string, hasSelection: boolean) => Page} pageOf menuList.menuPage
 * @param {string} ring the page the menu is on ('root' = the first page) @param {boolean} hasSelection
 * @param {number} part which part of a long page
 * @returns {{shown: string, title: string, side: {id: string, words: string, icon: string | null, page: string}[], sideOn: string | null,
 *   top: {item: MenuItem, needsSelection: boolean}[], out: {id: string, words: string, icon: string}, grid: MenuItem[], more: boolean, parts: number}}
 */
export function tabletLayout(pageOf, ring, hasSelection, part) {
	const root = pageOf('root', hasSelection);
	/** @type {{id: string, words: string, icon: string | null, page: string}[]} */
	const side = root.items.filter((i) => i.page).map((i) => ({ id: i.id, words: i.words, icon: i.icon, page: /** @type {string} */ (i.page) }));
	// "Selected" (the first page's way out while something is selected) is a page like the others here
	if (root.out.id === 'nav:object') side.unshift({ id: root.out.id, words: root.out.words, icon: root.out.icon, page: 'object' });
	const page = ring === 'root' ? root : pageOf(ring, hasSelection);
	const selected = pageOf('object', true).items;
	const top = [];
	for (const id of TABLET_TOP) {
		const own = root.items.find((i) => i.id === id);
		const item = own ?? selected.find((i) => i.id === id);
		if (item) top.push({ item, needsSelection: !own });
	}
	const onTop = new Set(top.map((t) => t.item.id));
	// NO PAGE MAY VANISH: the side holds so many; Settings is kept; what does not fit stands on the first page as buttons
	let kept = side;
	if (side.length > TABLET.SIDE.max) {
		kept = side.slice(0, TABLET.SIDE.max);
		const keep = side.find((s) => s.id === TABLET_KEEP);
		if (keep && !kept.includes(keep)) kept[kept.length - 1] = keep;
	}
	const atSide = new Set(kept.map((s) => s.id));
	const all = (ring === 'root' ? root.items.filter((i) => !i.page || !atSide.has(i.id)) : page.items).filter((i) => !onTop.has(i.id));
	const cells = TABLET.GRID.cols * TABLET.GRID.rows;
	const per = all.length > cells ? cells - 1 : cells;
	const parts = Math.max(1, Math.ceil(all.length / per));
	const at = ((part % parts) + parts) % parts;
	return {
		shown: ring,
		title: ring === 'root' ? 'Menu' : page.title,
		side: kept,
		sideOn: kept.find((s) => s.page === ring)?.id ?? null,
		top: top.slice(0, TABLET.TOP.max),
		// the first page closes; a page opened from the side closes too (the side is the way to another page); deeper pages go back
		out: ring !== 'root' && !kept.some((s) => s.page === ring) ? page.out : { id: 'close', words: 'Close', icon: 'x' },
		grid: all.slice(at * per, at * per + per),
		more: parts > 1,
		parts
	};
}

/**
 * The stick moves a cursor over the buttons: up and down, left and right; from the grid's left edge to the side,
 * from its top row to the quick jobs. Returns the id the cursor lands on (the same id when it cannot move).
 * @param {{side: string[], top: string[], grid: string[], out: string, more: boolean}} ids what is drawn now
 * @param {string | null} from @param {number} dx -1, 0, 1 @param {number} dy -1 up, 1 down
 */
export function tabletStep(ids, from, dx, dy) {
	const cols = TABLET.GRID.cols;
	const grid = ids.more ? [...ids.grid, TABLET_MORE] : ids.grid;
	const topRow = [...ids.top, ids.out];
	const first = grid[0] ?? ids.side[0] ?? topRow[0] ?? null;
	if (!from) return first;
	const clamp = (/** @type {string[]} */ list, /** @type {number} */ i) => list[Math.max(0, Math.min(list.length - 1, i))] ?? from;
	let i = grid.indexOf(from);
	if (i >= 0) {
		if (dx < 0 && i % cols === 0) return clamp(ids.side, Math.floor(i / cols));
		if (dx) return (i % cols) + dx < cols ? clamp(grid, i + dx) : from;
		if (dy < 0 && i < cols) return clamp(topRow, i % cols);
		return i + dy * cols < grid.length ? clamp(grid, i + dy * cols) : from;
	}
	i = ids.side.indexOf(from);
	if (i >= 0) {
		if (dx > 0) return clamp(grid, Math.min(i, Math.ceil(grid.length / cols) - 1) * cols);
		return dx ? from : clamp(ids.side, i + dy);
	}
	i = topRow.indexOf(from);
	if (i >= 0) {
		if (dy > 0) return clamp(grid, Math.min(i, cols - 1));
		return dy ? from : clamp(topRow, i + dx);
	}
	return first;
}

/** a letter's width against its height, on average (the panel font), a little wide so words never spill */
const LETTER = 0.62;

/**
 * A button's words so that they stay inside it and are never smaller than TABLET.WORDS_MIN: the size to draw at, and the
 * words, cut with "…" when even the smallest size does not hold them on `lines` lines.
 * Pure. @param {string} words @param {number} width metres for the words @param {number} lines @param {number} size the wished size
 * @returns {{size: number, text: string, cut: boolean}}
 */
export function tabletWords(words, width, lines, size) {
	let text = String(words ?? '');
	const least = Math.min(size, TABLET.WORDS_MIN);
	// the most letters that stand on `lines` lines at the smallest size (a tenth lost at the line ends)
	const most = Math.max(1, Math.floor(((lines > 1 ? 0.9 : 1) * width * lines) / (LETTER * least)));
	const cut = text.length > most;
	if (cut) text = text.slice(0, most - 1).trimEnd() + '…';
	const longest = Math.max(1, ...text.split(/[ \n\u00a0]+/).map((w) => w.length));
	const fit = lines > 1 ? Math.min(width / (longest * LETTER), (0.8 * width * lines) / (text.length * LETTER)) : width / (text.length * LETTER);
	return { size: Math.max(least, Math.min(size, fit)), text, cut };
}

/**
 * A button's label: two lines at the wished size; with a value line under it a little smaller; and a third line at the
 * smallest size before any word is cut. Pure. @param {string} words @param {number} width @param {boolean} withValue
 */
export function tabletLabel(words, width, withValue) {
	const two = tabletWords(words, width, 2, withValue ? TABLET.WORDS * 0.8 : TABLET.WORDS);
	return two.cut ? tabletWords(words, width, 3, TABLET.WORDS_MIN) : two;
}

/**
 * The press areas of a tablet layout, as boxes in the tablet's own metres (x to the right, y down from the top edge).
 * Pure; from the same TABLET numbers the drawer places its buttons with. @param {{side: any[], top: any[], grid: any[], more: boolean}} l
 * @returns {{id: string, x: number, y: number, w: number, h: number}[]}
 */
export function tabletRects(l) {
	const T = TABLET;
	const out = l.side.map((s, i) => ({ id: s.id, x: T.SIDE.x, y: T.SIDE.y + i * T.SIDE.step, w: T.SIDE.w, h: T.SIDE.h }));
	l.top.forEach((t, i) => out.push({ id: t.item.id, x: T.TOP.x + i * T.TOP.step, y: T.TOP.y, w: T.TOP.w, h: T.TOP.h }));
	out.push({ id: 'out', x: T.OUT.x, y: T.OUT.y, w: T.OUT.w, h: T.OUT.h });
	const cells = l.more ? [...l.grid.map((i) => i.id), TABLET_MORE] : l.grid.map((i) => i.id);
	cells.forEach((id, n) => out.push({ id, x: T.GRID.x + (n % T.GRID.cols) * T.GRID.stepX, y: T.GRID.y + Math.floor(n / T.GRID.cols) * T.GRID.stepY, w: T.GRID.w, h: T.GRID.h }));
	return out;
}

/** the least space between any two boxes, in metres (negative: two overlap) @param {{x: number, y: number, w: number, h: number}[]} rects */
export function leastGap(rects) {
	let least = Infinity;
	for (let i = 0; i < rects.length; i++)
		for (let j = i + 1; j < rects.length; j++) {
			const a = rects[i];
			const b = rects[j];
			const dx = Math.max(a.x - (b.x + b.w), b.x - (a.x + a.w));
			const dy = Math.max(a.y - (b.y + b.h), b.y - (a.y + a.h));
			least = Math.min(least, Math.max(dx, dy));
		}
	return least;
}
