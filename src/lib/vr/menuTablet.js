// THE TABLET, one of the menu styles: where the items of the one list (menuList.js) stand on it. Plain numbers and
// lists only, no drawing (VRMenuTablet.svelte draws it) and no item of its own but "More" (the next part of a long page).
import { writable } from 'svelte/store';

/** the tablet in metres: pages at the side, the quick jobs on top, the shown page's items as a grid */
export const TABLET = {
	W: 0.366,
	H: 0.25,
	SIDE_W: 0.082,
	SIDE: { x: 0.005, y: 0.008, w: 0.072, h: 0.033, step: 0.045, max: 5 },
	/** the top row: each button as wide as its icon and words need, the way out at the right edge (topBoxes) */
	TOP: { x: 0.092, y: 0.008, h: 0.029, gap: 0.012, least: 0.04, max: 3 },
	/** from the last button to the plate's lower edge, and round the plate's corners */
	FOOT: 0.008,
	CORNER: 0.012,
	TITLE_Y: 0.054,
	GRID: { x: 0.092, y: 0.07, w: 0.08, h: 0.033, stepX: 0.094, stepY: 0.045, cols: 3, rows: 4 },
	/** a page with few items draws them large: two columns */
	BIG: { x: 0.092, y: 0.07, w: 0.128, h: 0.045, stepX: 0.14, stepY: 0.057, cols: 2, rows: 3, words: 0.013, upTo: 6 },
	/** the first page's quick items (the most used of Add) under its own few: a heading and a grid of the usual buttons */
	QUICK: { titleY: 0.131, y: 0.143, max: 6, from: 'add' },
	/** a page without a title (the first page) starts this much higher: no empty band under the top row */
	NO_TITLE_UP: 0.018,
	WORDS: 0.0105,
	/** the smallest words: 0.88 degrees at the hand distance of 0.42 m (6.45 mm) */
	WORDS_MIN: 0.0065
};
/** a page that is always kept at the side when the list has it: the way out of VR and to the microphone */
export const TABLET_KEEP = 'nav:settings';
/**
 * The grid for so many buttons: few of them stand large in two columns, more in the usual three.
 * @param {number} count buttons in the grid, More included
 * @returns {{x: number, y: number, w: number, h: number, stepX: number, stepY: number, cols: number, rows: number, words: number}}
 */
export function tabletGridOf(count) {
	return count <= TABLET.BIG.upTo ? TABLET.BIG : { ...TABLET.GRID, words: TABLET.WORDS };
}

/**
 * How wide words draw, by letter kind (narrow, capital, wide, other), in the font's own proportions. Nearer than a flat
 * width per letter for short words ("Undo" against "Duplicate"). Pure.
 * @param {string} words @param {number} size @returns {number}
 */
export function wordsWidth(words, size) {
	let em = 0;
	for (const c of String(words ?? '')) em += /[iljI.,:;'|!]/.test(c) ? 0.28 : /[ftr ]/.test(c) ? 0.38 : /[mwMW]/.test(c) ? 0.9 : /[A-Z0-9]/.test(c) ? 0.7 : 0.6;
	return em * size;
}

/**
 * The top row's boxes: each button as wide as its icon and its words at the usual size need; the last one (the way out)
 * stands at the right edge. When they do not fit, all shrink alike. Pure.
 * @param {string[]} words the quick jobs' words, then the way out's @returns {{x: number, w: number}[]}
 */
export function topBoxes(words) {
	const T = TABLET;
	const right = T.W - T.SIDE.x;
	// the icon with its gaps (21 mm), the words by their letters, and 4 mm so the last letter never wraps
	let widths = words.map((w) => Math.max(T.TOP.least, wordsWidth(w, T.WORDS) + 0.025));
	const room = right - T.TOP.x - T.TOP.gap * (widths.length - 1);
	const sum = widths.reduce((a, b) => a + b, 0);
	if (sum > room) widths = widths.map((w) => (w * room) / sum);
	let x = T.TOP.x;
	const out = widths.map((w) => {
		const box = { x, w };
		x += w + T.TOP.gap;
		return box;
	});
	if (out.length) out[out.length - 1].x = right - out[out.length - 1].w;
	return out;
}

/** a grid moved up @template {{y: number}} G @param {G} box @param {number} up @returns {G} */
const lifted = (box, up) => (up ? { ...box, y: box.y - up } : box);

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
 *   top: {item: MenuItem, needsSelection: boolean}[], out: {id: string, words: string, icon: string}, grid: MenuItem[], gridBox: ReturnType<typeof tabletGridOf>, quick: MenuItem[], quickTitle: string, quickY: number, topAt: {x: number, w: number}[], height: number, more: boolean, parts: number}}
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
	// the first page has few items of its own: under them stand the first of the Add page, one press nearer
	/** @type {MenuItem[]} */ let quick = [];
	let quickTitle = '';
	if (ring === 'root' && all.length <= TABLET.BIG.cols) {
		const from = side.find((s) => s.page === TABLET.QUICK.from);
		if (from) {
			quick = pageOf(TABLET.QUICK.from, hasSelection).items.filter((i) => !i.page && !onTop.has(i.id) && !all.some((a) => a.id === i.id)).slice(0, TABLET.QUICK.max);
			quickTitle = from.words;
		}
	}
	const at = ((part % parts) + parts) % parts;
	const shownTop = top.slice(0, TABLET.TOP.max);
	const out = ring !== 'root' && !kept.some((s) => s.page === ring) ? page.out : { id: 'close', words: 'Close', icon: 'x' };
	const topAt = topBoxes([...shownTop.map((t) => t.item.words), out.words]);
	const gridBox = lifted(tabletGridOf(Math.min(all.length, cells)), ring === 'root' ? TABLET.NO_TITLE_UP : 0);
	const quickY = TABLET.QUICK.y - (ring === 'root' ? TABLET.NO_TITLE_UP : 0);
	const grid = all.slice(at * per, at * per + per);
	// the plate is as tall as its buttons need, never shorter than its side column; its top edge never moves
	const sideFoot = TABLET.SIDE.y + Math.max(0, kept.length - 1) * TABLET.SIDE.step + TABLET.SIDE.h;
	const height = Math.max(sideFoot, ...tabletRects({ side: kept, top: shownTop, grid, more: parts > 1, gridBox, quick, quickY, topAt }).map((r) => r.y + r.h)) + TABLET.FOOT;
	return {
		shown: ring,
		title: ring === 'root' ? '' : page.title,
		quick,
		quickTitle,
		side: kept,
		sideOn: kept.find((s) => s.page === ring)?.id ?? null,
		top: shownTop,
		topAt,
		height,
		// the first page closes; a page opened from the side closes too (the side is the way to another page); deeper pages go back
		out,
		grid,
		gridBox,
		quickY,
		more: parts > 1,
		parts
	};
}

/**
 * The stick moves a cursor over the buttons: up and down, left and right; from the grid's left edge to the side,
 * from its top row to the quick jobs. Returns the id the cursor lands on (the same id when it cannot move).
 * @param {{side: string[], top: string[], grid: string[], out: string, more: boolean, cols?: number, quick?: string[]}} ids what is drawn now
 * @param {string | null} from @param {number} dx -1, 0, 1 @param {number} dy -1 up, 1 down
 */
export function tabletStep(ids, from, dx, dy) {
	const cols = ids.cols ?? TABLET.GRID.cols;
	const grid = ids.more ? [...ids.grid, TABLET_MORE] : ids.grid;
	const topRow = [...ids.top, ids.out];
	const quick = ids.quick ?? [];
	const first = grid[0] ?? ids.side[0] ?? topRow[0] ?? null;
	if (!from) return first;
	const clamp = (/** @type {string[]} */ list, /** @type {number} */ i) => list[Math.max(0, Math.min(list.length - 1, i))] ?? from;
	let i = grid.indexOf(from);
	if (i >= 0) {
		if (dx < 0 && i % cols === 0) return clamp(ids.side, Math.floor(i / cols));
		if (dx) return (i % cols) + dx < cols ? clamp(grid, i + dx) : from;
		if (dy < 0 && i < cols) return clamp(topRow, i % cols);
		if (i + dy * cols < grid.length) return clamp(grid, i + dy * cols);
		return dy > 0 && quick.length ? clamp(quick, i % cols) : from; // under the grid: the quick items
	}
	i = quick.indexOf(from);
	if (i >= 0) {
		const q = TABLET.GRID.cols;
		if (dx < 0 && i % q === 0) return clamp(ids.side, Math.ceil(grid.length / cols) + Math.floor(i / q));
		if (dx) return (i % q) + dx < q ? clamp(quick, i + dx) : from;
		if (dy < 0 && i < q) return grid.length ? clamp(grid, (Math.ceil(grid.length / cols) - 1) * cols + Math.min(i % q, cols - 1)) : clamp(topRow, i % q);
		return i + dy * q < quick.length && i + dy * q >= 0 ? quick[i + dy * q] : from;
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
const LETTER = 0.55;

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
 * @param {number} [size] the wished size
 */
export function tabletLabel(words, width, withValue, size = TABLET.WORDS) {
	if (withValue) {
		// beside a value line: one line at full size when it fits, else smaller on up to three
		const one = tabletWords(words, width, 1, size);
		if (!one.cut && one.size >= size - 1e-9 && wordsWidth(words, size) <= width) return { ...one, oneLine: true };
	}
	const two = tabletWords(words, width, 2, withValue ? size * 0.8 : size);
	return two.cut ? tabletWords(words, width, 3, TABLET.WORDS_MIN) : two;
}

/**
 * The press areas of a tablet layout, as boxes in the tablet's own metres (x to the right, y down from the top edge).
 * Pure; from the same TABLET numbers the drawer places its buttons with. @param {{side: any[], top: any[], grid: any[], more: boolean, gridBox?: any, quick?: any[], quickY?: number, topAt?: {x: number, w: number}[]}} l
 * @returns {{id: string, x: number, y: number, w: number, h: number}[]}
 */
export function tabletRects(l) {
	const T = TABLET;
	const out = l.side.map((s, i) => ({ id: s.id, x: T.SIDE.x, y: T.SIDE.y + i * T.SIDE.step, w: T.SIDE.w, h: T.SIDE.h }));
	const at = l.topAt ?? topBoxes([...l.top.map((t) => t.item.words ?? ''), 'Close']);
	l.top.forEach((t, i) => out.push({ id: t.item.id, x: at[i].x, y: T.TOP.y, w: at[i].w, h: T.TOP.h }));
	out.push({ id: 'out', x: at[l.top.length].x, y: T.TOP.y, w: at[l.top.length].w, h: T.TOP.h });
	const cells = l.more ? [...l.grid.map((i) => i.id), TABLET_MORE] : l.grid.map((i) => i.id);
	const G = l.gridBox ?? T.GRID;
	cells.forEach((id, n) => out.push({ id, x: G.x + (n % G.cols) * G.stepX, y: G.y + Math.floor(n / G.cols) * G.stepY, w: G.w, h: G.h }));
	(l.quick ?? []).forEach((q, n) => out.push({ id: q.id, x: T.GRID.x + (n % T.GRID.cols) * T.GRID.stepX, y: (l.quickY ?? T.QUICK.y) + Math.floor(n / T.GRID.cols) * T.GRID.stepY, w: T.GRID.w, h: T.GRID.h }));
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
