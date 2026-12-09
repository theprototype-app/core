// 110 reference-trace: what the reference suites share (agent-reference-110, connector-reference-110,
// connector-reference-peer-110). The test picture is Request 3's: an arrow with a round hole, 800 x 600 pixels, black
// on white, drawn in the page and added through the app's own add path (underlays.addUnderlay).

/** the arrow's outline in SOURCE pixels (800 x 600), and its hole */
const ARROW = [[100, 250], [450, 250], [450, 150], [700, 300], [450, 450], [450, 350], [100, 350]];
const HOLE = { c: [300, 300], r: 30 };
/** lying flat, face up, picture-up towards -Z (what the Reference images window makes from a north-facing view) */
const FLAT = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2];

/** the arrow's outline in the pixels of a picture whose longest side is `side` (800 source pixels wide) @param {number} side */
const outline = (side) => ARROW.map(([x, y]) => [(x * side) / 800, (y * side) / 800]);
/** the hole as an n-gon in the same pixels @param {number} side @param {number} [n] */
const holeRing = (side, n = 32) =>
	Array.from({ length: n }, (_, i) => {
		const a = (i / n) * Math.PI * 2;
		return [((HOLE.c[0] + HOLE.r * Math.cos(a)) * side) / 800, ((HOLE.c[1] + HOLE.r * Math.sin(a)) * side) / 800];
	});

/**
 * the PERSON adds the arrow as a reference image
 * @param {any} page
 * @param {{name?: string, position?: number[], width?: number, mode?: string, quaternion?: number[], share?: boolean}} [o]
 * @returns {Promise<{id: string, name: string, px: number[]} | null>}
 */
function addArrow(page, o = {}) {
	return page.evaluate(
		async (o) => {
			const c = document.createElement('canvas');
			c.width = 800;
			c.height = 600;
			const g = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
			g.fillStyle = '#ffffff';
			g.fillRect(0, 0, 800, 600);
			g.fillStyle = '#000000';
			g.beginPath();
			o.arrow.forEach((/** @type {number[]} */ p, /** @type {number} */ i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
			g.closePath();
			g.fill();
			g.fillStyle = '#ffffff';
			g.beginPath();
			g.arc(o.hole.c[0], o.hole.c[1], o.hole.r, 0, Math.PI * 2);
			g.fill();
			const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
			const U = window.__tp.test.v1.underlays;
			const u = await U.addUnderlay(new File([blob], o.name, { type: 'image/png' }), { mode: o.mode, position: o.position, quaternion: o.quaternion, width: o.width });
			if (u && o.share) U.setUnderlayShared(u.id, true);
			return u ? { id: u.id, name: u.name, px: u.px } : null;
		},
		{ arrow: ARROW, hole: HOLE, name: o.name ?? 'arrow.png', position: o.position ?? [-4, 0.004, 0], width: o.width ?? 4, mode: o.mode ?? 'ground', quaternion: o.quaternion ?? FLAT, share: o.share === true }
	);
}

/** one of this page's own reference rows, as the store holds it @param {any} page @param {string} id */
const rowOf = (page, id) =>
	page.evaluate((id) => {
		/** @type {any} */ let list;
		window.__tp.test.v1.underlays.underlays.subscribe((/** @type {any} */ v) => (list = v))();
		const u = (list ?? []).find((/** @type {any} */ r) => r.id === id);
		return u ? { id: u.id, name: u.name, position: u.position, quaternion: u.quaternion, width: u.width, opacity: u.opacity, visible: u.visible, shared: u.shared === true, locked: u.locked === true, mode: u.mode, owner: u.owner ?? null } : null;
	}, id);

/** an image's own size and how much of it is dark / pink @param {any} page @param {string} url a data URL */
const pixelsOf = (page, url) =>
	page.evaluate(async (url) => {
		const img = new Image();
		await new Promise((res, rej) => {
			img.onload = res;
			img.onerror = rej;
			img.src = url;
		});
		const c = document.createElement('canvas');
		c.width = img.naturalWidth;
		c.height = img.naturalHeight;
		const g = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d', { willReadFrequently: true }));
		g.drawImage(img, 0, 0);
		const d = g.getImageData(0, 0, c.width, c.height).data;
		let dark = 0;
		let pink = 0;
		for (let i = 0; i < d.length; i += 4) {
			if (d[i] < 90 && d[i + 1] < 90 && d[i + 2] < 90) dark++;
			if (d[i] > 150 && d[i] - d[i + 1] > 60 && d[i + 2] > d[i + 1] + 20) pink++;
		}
		return { w: c.width, h: c.height, total: c.width * c.height, dark, pink };
	}, url);

/**
 * intersection over union of a white-on-black MASK and the DARK figure of a picture, both read at the mask's own size
 * @param {any} page @param {string} maskUrl @param {string} pictureUrl
 * @returns {Promise<{iou: number, mask: number, truth: number, size: number[], picture: number[]}>}
 */
const iou = (page, maskUrl, pictureUrl) =>
	page.evaluate(
		async ({ m, p }) => {
			const load = (/** @type {string} */ src) =>
				new Promise((res, rej) => {
					const i = new Image();
					i.onload = () => res(i);
					i.onerror = rej;
					i.src = src;
				});
			/** @type {any[]} */
			const [mi, pi] = await Promise.all([load(m), load(p)]);
			const w = mi.naturalWidth;
			const hh = mi.naturalHeight;
			const read = (/** @type {any} */ img) => {
				const c = document.createElement('canvas');
				c.width = w;
				c.height = hh;
				const g = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d', { willReadFrequently: true }));
				g.drawImage(img, 0, 0, w, hh);
				return g.getImageData(0, 0, w, hh).data;
			};
			const a = read(mi);
			const b = read(pi);
			let inter = 0;
			let uni = 0;
			let na = 0;
			let nb = 0;
			for (let i = 0; i < a.length; i += 4) {
				const A = a[i] > 127;
				const B = b[i] < 128;
				if (A) na++;
				if (B) nb++;
				if (A && B) inter++;
				if (A || B) uni++;
			}
			return { iou: Math.round((inter / Math.max(1, uni)) * 10000) / 10000, mask: na, truth: nb, size: [w, hh], picture: [pi.naturalWidth, pi.naturalHeight] };
		},
		{ m: maskUrl, p: pictureUrl }
	);

/** how much of two pictures of one size differs (a share of the pixels, 0..1; 1 when the sizes differ) @param {any} page @param {string} a @param {string} b */
const diff = (page, a, b) =>
	page.evaluate(
		async ({ a, b }) => {
			const load = (/** @type {string} */ src) =>
				new Promise((res, rej) => {
					const i = new Image();
					i.onload = () => res(i);
					i.onerror = rej;
					i.src = src;
				});
			/** @type {any[]} */
			const [ia, ib] = await Promise.all([load(a), load(b)]);
			if (ia.naturalWidth !== ib.naturalWidth || ia.naturalHeight !== ib.naturalHeight) return 1;
			const read = (/** @type {any} */ img) => {
				const c = document.createElement('canvas');
				c.width = img.naturalWidth;
				c.height = img.naturalHeight;
				const g = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d', { willReadFrequently: true }));
				g.drawImage(img, 0, 0);
				return g.getImageData(0, 0, c.width, c.height).data;
			};
			const da = read(ia);
			const db = read(ib);
			let n = 0;
			for (let i = 0; i < da.length; i += 4) if (Math.abs(da[i] - db[i]) > 24 || Math.abs(da[i + 1] - db[i + 1]) > 24 || Math.abs(da[i + 2] - db[i + 2]) > 24) n++;
			return Math.round((n / (da.length / 4)) * 10000) / 10000;
		},
		{ a, b }
	);

/** the world box of one scene object on a page (null when it is not there) @param {any} page @param {string} uuid */
const worldBox = (page, uuid) =>
	page.evaluate((u) => {
		const s = window.__tp.test.v1;
		/** @type {any} */ let g;
		s.objectsGroup.subscribe((/** @type {any} */ x) => (g = x))();
		const o = g?.getObjectByProperty('uuid', u);
		if (!o) return null;
		o.updateWorldMatrix(true, true);
		const b = new s.THREE.Box3().setFromObject(o);
		return { min: b.min.toArray(), max: b.max.toArray(), type: o.userData?.vector ? 'vector' : String(o.geometry?.type ?? o.type) };
	}, uuid);

/** an object's size in its OWN frame (geometry box times its world scale): a turned object's world box is larger
 * @param {any} page @param {string} uuid @returns {Promise<number[] | null>} */
const ownSize = (page, uuid) =>
	page.evaluate((u) => {
		const s = window.__tp.test.v1;
		/** @type {any} */ let g;
		s.objectsGroup.subscribe((/** @type {any} */ x) => (g = x))();
		const o = g?.getObjectByProperty('uuid', u);
		if (!o?.geometry) return null;
		o.updateWorldMatrix(true, false);
		o.geometry.computeBoundingBox();
		const size = o.geometry.boundingBox.getSize(new s.THREE.Vector3());
		const scale = new s.THREE.Vector3().setFromMatrixScale(o.matrixWorld);
		return [size.x * scale.x, size.y * scale.y, size.z * scale.z];
	}, uuid);

/** the newest toasts' texts @param {any} page */
const toasts = (page) =>
	page.evaluate(() => {
		/** @type {any} */ let v;
		window.__tp.test.v1.toastStore.subscribe((/** @type {any} */ x) => (v = x))();
		return (v ?? []).map((/** @type {any} */ t) => (typeof t === 'string' ? t : (t?.text ?? '')));
	});

/** press a card's button by its exact label (the newest one) @param {any} page @param {string} label @returns {Promise<boolean>} */
async function press(page, label) {
	const esc = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const btn = page.locator('button', { hasText: new RegExp('^\\s*' + esc + '\\s*$') }).last();
	for (let i = 0; i < 40; i++) {
		if ((await btn.count()) > 0 && (await btn.dispatchEvent('click', {}, { timeout: 3000 }).then(() => true, () => false))) return true;
		await new Promise((r) => setTimeout(r, 250));
	}
	return false;
}

/** the reference-ask debug view of a page (asked / allowed / refused / ownerAsked, kept answers) @param {any} page @param {any} [o] */
const askState = (page, o) => page.evaluate((o) => (window.__tp.test.v1.referenceAsk ?? /** @type {any} */ (window).__tp?.test.v1?.referenceAsk)?.state(o) ?? null, o ?? null);

const near = (/** @type {number} */ a, /** @type {number} */ b, eps = 0.02) => Math.abs(a - b) <= eps;


// 110-reference-trace-b (rows 4, 5, 8): THE BOTTLE, a side view 600 x 800 pixels (black on white), its axis at x 300.
// One side of its outline in SOURCE pixels, bottom to top: base 220 px across, a curved shoulder, a 70 px neck.
const BOTTLE_AXIS = 300;
const BOTTLE_BOTTOM = 740;
const BOTTLE_TOP = 90;
const BOTTLE_SIDE = (() => {
	/** @type {number[][]} */
	const pts = [[300, 740], [410, 740], [410, 420]];
	for (let i = 1; i <= 16; i++) {
		const t = i / 16;
		pts.push([335 + (75 * (1 + Math.cos(Math.PI * t))) / 2, 420 - 160 * t]);
	}
	pts.push([335, 90], [300, 90]);
	return pts;
})();
/** the side in the pixels of a picture whose longest side is `side` (800 source pixels tall); `off` pushes every point
 * that is not on the axis outwards by that many of those pixels (points placed by eye, a little wide) */
const bottleSide = (/** @type {number} */ side, off = 0) =>
	BOTTLE_SIDE.map(([x, y]) => {
		const k = side / 800;
		return [x * k + (x > BOTTLE_AXIS ? off : 0), y * k];
	});

/** the bottle picture as PNG bytes (an array of numbers, so it crosses page.evaluate) @param {any} page */
const bottlePng = (page) =>
	page.evaluate(async (side) => {
		const c = document.createElement('canvas');
		c.width = 600;
		c.height = 800;
		const g = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
		g.fillStyle = '#ffffff';
		g.fillRect(0, 0, 600, 800);
		g.fillStyle = '#000000';
		g.beginPath();
		const ring = [...side, ...side.slice().reverse().map((/** @type {number[]} */ p) => [600 - p[0], p[1]])];
		ring.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
		g.closePath();
		g.fill();
		const blob = /** @type {Blob} */ (await new Promise((r) => c.toBlob(r, 'image/png')));
		return Array.from(new Uint8Array(await blob.arrayBuffer()));
	}, BOTTLE_SIDE);

/** the PERSON puts the bottle into their Library (Explorer), optionally shared with the session
 * @param {any} page @param {{name?: string, share?: boolean}} [o] @returns {Promise<{id: string, hash: string, name: string}>} */
async function bottleToLibrary(page, o = {}) {
	const bytes = await bottlePng(page);
	return page.evaluate(
		async (o) => {
			const s = window.__tp.test.v1;
			const item = await s.explorer.addItemFromBytes(new Uint8Array(o.bytes).buffer, o.name, null);
			if (o.share) s.sharedLibrary.shareItem(item.id);
			return { id: item.id, hash: item.hash, name: item.name };
		},
		{ bytes, name: o.name ?? 'bottle-side.png', share: o.share === true }
	);
}

/** the PERSON adds the bottle as a reference image of their own, standing (mode view) @param {any} page @param {{share?: boolean, width?: number, position?: number[]}} [o] */
async function addBottle(page, o = {}) {
	const bytes = await bottlePng(page);
	return page.evaluate(
		async (o) => {
			const U = window.__tp.test.v1.underlays;
			const u = await U.addUnderlay(new File([new Uint8Array(o.bytes)], 'bottle.png', { type: 'image/png' }), { mode: 'view', position: o.position, quaternion: [0, 0, 0, 1], width: o.width });
			if (u && o.share) U.setUnderlayShared(u.id, true);
			return u ? { id: u.id, name: u.name, px: u.px } : null;
		},
		{ bytes, share: o.share === true, width: o.width ?? 0.6, position: o.position ?? [2, 0.4, 0] }
	);
}

// 110-trace-button: a floor plan, flat art the tracer is for. 800 x 600, black walls 18 px on white: an outer ring
// (100,100)-(700,500) and an inner wall at x 400 with a door gap (y 280..340); the door's swing is a 2 px arc that
// touches the wall (the spike's "thin lines that touch the thing get traced with it"; trace.minWidth leaves it out).
const PLAN = { outer: [100, 100, 700, 500], wall: 18, inner: 400, gap: [280, 340] };
/** a wall pixel to trace from (source pixels) */
const PLAN_AT = [109, 300];
/** the PERSON adds the plan as a reference (flat, shared or not); also answers the walls-only picture (truth for IoU)
 * @param {any} page @param {{share?: boolean, name?: string, position?: number[], width?: number}} [o] */
function addPlan(page, o = {}) {
	return page.evaluate(
		async (o) => {
			const P = o.plan;
			const draw = (/** @type {boolean} */ swing) => {
				const c = document.createElement('canvas');
				c.width = 800;
				c.height = 600;
				const g = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
				g.fillStyle = '#ffffff';
				g.fillRect(0, 0, 800, 600);
				g.fillStyle = '#000000';
				const [x0, y0, x1, y1] = P.outer;
				const w = P.wall;
				g.fillRect(x0, y0, x1 - x0, w);
				g.fillRect(x0, y1 - w, x1 - x0, w);
				g.fillRect(x0, y0, w, y1 - y0);
				g.fillRect(x1 - w, y0, w, y1 - y0);
				const xi = P.inner - w / 2;
				g.fillRect(xi, y0, w, P.gap[0] - y0);
				g.fillRect(xi, P.gap[1], w, y1 - P.gap[1]);
				if (swing) {
					// the door leaf drawn open and its swing: 2 px lines touching the wall at the hinge
					g.strokeStyle = '#000000';
					g.lineWidth = 2;
					g.beginPath();
					g.moveTo(P.inner + w / 2, P.gap[1]);
					g.lineTo(P.inner + w / 2 + (P.gap[1] - P.gap[0]), P.gap[1]);
					g.arc(P.inner + w / 2, P.gap[1], P.gap[1] - P.gap[0], 0, -Math.PI / 2, true);
					g.stroke();
				}
				return c;
			};
			const pic = draw(true);
			const truth = draw(false).toDataURL('image/png');
			const blob = await new Promise((r) => pic.toBlob(r, 'image/png'));
			const U = window.__tp.test.v1.underlays;
			const u = await U.addUnderlay(new File([blob], o.name, { type: 'image/png' }), { mode: 'ground', position: o.position, quaternion: o.quaternion, width: o.width });
			if (u && o.share) U.setUnderlayShared(u.id, true);
			return u ? { id: u.id, name: u.name, px: u.px, truth } : null;
		},
		{ plan: PLAN, name: o.name ?? 'plan.png', position: o.position ?? [4, 0.004, 0], width: o.width ?? 8, quaternion: FLAT, share: o.share === true }
	);
}

module.exports = { PLAN, PLAN_AT, addPlan, ARROW, HOLE, FLAT, outline, holeRing, addArrow, rowOf, pixelsOf, iou, diff, worldBox, ownSize, toasts, press, askState, near, BOTTLE_AXIS, BOTTLE_BOTTOM, BOTTLE_TOP, BOTTLE_SIDE, bottleSide, bottleToLibrary, addBottle };
