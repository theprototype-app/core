// BUILD IN, the pure half: which pieces, in which order, when each one stands. Plain boxes in, numbers out,
// so every peer (and every frame of an export) reaches the same picture from the same elapsed time.
import { num } from './nodes/coerce.js';

/** the most blocks one build draws; past it small pieces share their group's block */
export const PIECE_CAP = 400;
/** the shortest share of the whole time one piece fills in, so neighbours overlap in a big build */
const MIN_SHARE = 0.15;

/**
 * A box is [minX, minY, minZ, maxX, maxY, maxZ]; a tree node is one object that may hold smaller pieces.
 * @typedef {{ id: string, box: number[], children?: PieceNode[], ref?: any }} PieceNode
 * @typedef {{ parts: PieceNode[], box: number[] }} Piece
 */

/** how long a build takes: the node's `seconds`, the rule its `schedule.at` applies @param {any} data */
export function buildSeconds(data) {
	return Math.min(120, Math.max(0.1, num(data?.seconds ?? 4)));
}

/** @param {number[][]} boxes */
export function unionBox(boxes) {
	return boxes.reduce((a, b) => a.map((v, i) => (i < 3 ? Math.min(v, b[i]) : Math.max(v, b[i]))));
}

/** @param {number[]} b */
const size = (b) => b[3] - b[0] + (b[4] - b[1]) + (b[5] - b[2]);

/** Open the biggest groups first while the count stays inside the cap: what is left shut is one piece. @param {PieceNode[]} roots @param {number} [cap] @returns {PieceNode[]} */
export function openGroups(roots, cap = PIECE_CAP) {
	const out = [...roots];
	const shut = out.filter((n) => n.children?.length);
	while (shut.length) {
		let at = 0;
		for (let i = 1; i < shut.length; i++) if (size(shut[i].box) > size(shut[at].box)) at = i;
		const [node] = shut.splice(at, 1);
		const kids = node.children ?? [];
		if (out.length - 1 + kids.length > cap) continue;
		out.splice(out.indexOf(node), 1, ...kids);
		shut.push(...kids.filter((k) => k.children?.length));
	}
	return out;
}

/** centimetres, so float noise between peers never swaps two pieces @param {number} v */
const cm = (v) => Math.round(v * 100);

/**
 * The pieces in building order. Ties go outward from the middle, then by id: never by list order, which peers
 * may not share. More than `cap` loose objects: neighbours in the order share a block.
 * @param {PieceNode[]} roots @param {string} order @param {number} [cap] @returns {Piece[]}
 */
export function planPieces(roots, order, cap = PIECE_CAP) {
	if (!roots.length) return [];
	const nodes = openGroups(roots, cap);
	const all = unionBox(nodes.map((n) => n.box));
	const mid = [0, 1, 2].map((i) => (all[i] + all[i + 3]) / 2);
	const keyed = nodes.map((node) => {
		const b = node.box;
		return { node, low: cm(b[1]), far: cm(Math.hypot(...mid.map((m, i) => (b[i] + b[i + 3]) / 2 - m))) };
	});
	const near = order === 'near to far';
	keyed.sort((a, b) => (near ? 0 : a.low - b.low) || a.far - b.far || a.low - b.low || (a.node.id < b.node.id ? -1 : 1));
	const per = Math.ceil(nodes.length / cap);
	/** @type {Piece[]} */
	const out = [];
	for (let i = 0; i < keyed.length; i += per) {
		const parts = keyed.slice(i, i + per).map((k) => k.node);
		out.push({ parts, box: unionBox(parts.map((p) => p.box)) });
	}
	return out;
}

/** How full piece `i` of `n` is `elapsed` seconds in: 0 waiting, 1 = the real object stands. @param {number} i @param {number} n @param {string} order @param {number} elapsed @param {number} seconds */
export function pieceFill(i, n, order, elapsed, seconds) {
	const share = order === 'all at once' ? 1 : Math.min(1, Math.max(MIN_SHARE, 1 / n));
	const start = n > 1 ? (i / (n - 1)) * (1 - share) : 0;
	return Math.min(1, Math.max(0, (elapsed / seconds - start) / share));
}

/** Seconds since `stamp`, or -1 when nothing is building then. Rounded, so an export's frames repeat exactly. @param {number | null} stamp @param {number} time @param {number} seconds */
export function buildElapsed(stamp, time, seconds) {
	if (stamp === null) return -1;
	const elapsed = Math.round((time - stamp) * 1e4) / 1e4;
	return elapsed >= 0 && elapsed < seconds ? elapsed : -1;
}
