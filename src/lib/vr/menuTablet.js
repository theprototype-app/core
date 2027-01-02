// THE TABLET, one of the menu styles: where the items of the one list (menuList.js) stand on it. Plain numbers and
// lists only, no drawing (VRMenuTablet.svelte draws it) and no item of its own but "More" (the next part of a long page).
import { writable } from 'svelte/store';

/** the tablet in metres: pages at the side, the quick jobs on top, the shown page's items as a grid */
export const TABLET = {
	W: 0.33,
	H: 0.244,
	SIDE_W: 0.074,
	SIDE: { x: 0.005, y: 0.008, w: 0.064, h: 0.033, step: 0.045, max: 5 },
	TOP: { x: 0.084, y: 0.008, w: 0.049, h: 0.029, step: 0.063, max: 3 },
	OUT: { x: 0.285, y: 0.008, w: 0.037, h: 0.029 },
	TITLE_Y: 0.054,
	GRID: { x: 0.084, y: 0.07, w: 0.07, h: 0.029, stepX: 0.084, stepY: 0.041, cols: 3, rows: 4 },
	WORDS: 0.0105
};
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
	const all = (ring === 'root' ? root.items.filter((i) => !i.page) : page.items).filter((i) => !onTop.has(i.id));
	const cells = TABLET.GRID.cols * TABLET.GRID.rows;
	const per = all.length > cells ? cells - 1 : cells;
	const parts = Math.max(1, Math.ceil(all.length / per));
	const at = ((part % parts) + parts) % parts;
	return {
		shown: ring,
		title: ring === 'root' ? 'Menu' : page.title,
		side: side.slice(0, TABLET.SIDE.max),
		sideOn: side.find((s) => s.page === ring)?.id ?? null,
		top: top.slice(0, TABLET.TOP.max),
		// the first page closes; a page opened from the side closes too (the side is the way to another page); deeper pages go back
		out: ring !== 'root' && !side.some((s) => s.page === ring) ? page.out : { id: 'close', words: 'Close', icon: 'x' },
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
const LETTER = 0.56;

/**
 * The size of a button's words so that they stay inside it: at most `lines` lines, no word wider than the button.
 * Pure. @param {string} words @param {number} width metres for the words @param {number} lines @param {number} size the wished size
 * @returns {number} the size to draw at (never under 60 % of the wished one)
 */
export function tabletWordsSize(words, width, lines, size) {
	const text = String(words ?? '');
	const longest = Math.max(1, ...text.split(/[ \n]+/).map((w) => w.length));
	const oneWord = width / (longest * LETTER);
	// the whole text on `lines` lines, with a fifth lost at the line ends
	const all = (width * lines * 0.8) / (Math.max(1, text.length) * LETTER);
	return Math.max(size * 0.6, Math.min(size, lines > 1 ? Math.min(oneWord, Math.max(all, width / (text.length * LETTER))) : width / (text.length * LETTER || 1)));
}
