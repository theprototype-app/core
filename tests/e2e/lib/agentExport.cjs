'use strict';
// Shared by the agent export suites (agent-export-*.test.cjs): a host page with a real MCP bridge joined, tool calls
// through it, what the HOST holds for an object, and the host's own GLB export (fileHandler.gltfBytesFor) parsed.
const h = require('../helpers.cjs');
const { startBridge, call, json, bounded } = require('./agentBridge.cjs');

const BASE = h.URL.replace(/\/+$/, '');
const short = (/** @type {any} */ v) => JSON.stringify(v ?? null).slice(0, 300);
const near = (/** @type {any} */ a, /** @type {number[]} */ b, eps = 0.01) => Array.isArray(a) && a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < eps);

/** a closed box of quads, `s` half wide, standing on y = 0, with optional per-vertex colours @param {number} s @param {number[][]} [colors] */
const box = (s, colors) => ({
	vertices: [[-s, 0, -s], [s, 0, -s], [s, 2 * s, -s], [-s, 2 * s, -s], [-s, 0, s], [s, 0, s], [s, 2 * s, s], [-s, 2 * s, s]],
	faces: [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [3, 7, 6, 2], [0, 4, 7, 3], [1, 2, 6, 5]],
	...(colors ? { colors } : {}),
	unwrap: false
});

/** the uuid a create answer names @param {any} r */
const idOf = (r) => r?.created?.[0]?.uuid ?? r?.created?.uuid ?? r?.uuid;

/** export `uuids` from the HOST as a GLB: {json, size} @param {any} page @param {string[]} uuids */
async function exportGlb(page, uuids) {
	const b64 = await page.evaluate(async (/** @type {string[]} */ uuids) => {
		const s = /** @type {any} */ (window).__tp.test.v1;
		/** @type {any} */ let g;
		s.objectsGroup.subscribe((/** @type {any} */ x) => (g = x))();
		const roots = uuids.map((u) => g.getObjectByProperty('uuid', u));
		const b = new Uint8Array(await s.fileHandler.gltfBytesFor(roots, { binary: true }));
		let o = '';
		for (let i = 0; i < b.length; i += 32768) o += String.fromCharCode(...b.subarray(i, i + 32768));
		return btoa(o);
	}, uuids);
	const buf = Buffer.from(b64, 'base64');
	if (buf.length < 20 || buf.readUInt32LE(0) !== 0x46546c67) throw new Error('the export gave no GLB (' + buf.length + ' bytes)');
	const len = buf.readUInt32LE(12);
	return { json: JSON.parse(buf.subarray(20, 20 + len).toString('utf8')), size: buf.length };
}

/** what the HOST holds for one object @param {any} page @param {string} uuid */
const onHost = (page, uuid) =>
	page.evaluate((/** @type {string} */ u) => {
		/** @type {any} */ let g;
		/** @type {any} */ (window).__tp.test.v1.objectsGroup.subscribe((/** @type {any} */ x) => (g = x))();
		const o = g?.getObjectByProperty('uuid', u);
		if (!o) return null;
		const r3 = (/** @type {number} */ n) => Math.round(n * 1000) / 1000;
		const m = Array.isArray(o.material) ? o.material[0] : o.material;
		return {
			name: o.name,
			pos: o.position.toArray().map(r3),
			rot: [o.rotation.x, o.rotation.y, o.rotation.z].map(r3),
			verts: o.geometry?.attributes?.position?.count ?? 0,
			hasColor: !!o.geometry?.attributes?.color,
			vertexColors: !!m?.vertexColors,
			matColor: m?.color?.getHexString?.() ?? null,
			map: !!m?.map,
			mapReady: !!m?.map?.image
		};
	}, uuid);

/** the first GLB node that draws, its first primitive and that primitive's material @param {any} j */
function firstMesh(j) {
	const node = (j.nodes || []).find((/** @type {any} */ n) => n.mesh !== undefined) ?? null;
	const prim = node ? j.meshes[node.mesh].primitives[0] : null;
	const mat = prim && prim.material !== undefined ? j.materials[prim.material] : null;
	return { node, prim, mat };
}

/** a host page with an agent bridge joined; T(name, args) calls a tool and returns its parsed answer @param {any} browser @param {any} [options] setupPage's */
async function hostWithAgent(browser, options) {
	const A = await h.setupPage(browser, 'host', options);
	let changed = 0;
	const id = await A.page.evaluate(() => new Promise((r) => /** @type {any} */ (window).__tp.test.v1.peers.subscribe((/** @type {any} */ p) => r(p?.peer?.id))()));
	const B = await startBridge([BASE + '/#' + id], () => changed++);
	await h.approveButton(A.page).click({ timeout: 120000 });
	await h.eventually(async () => changed, (n) => n > 0, 'premise: the host tools arrived', 60000);
	let st = null;
	for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
		st = json(await call(B.client, 'status'));
		if (!(st.joined && !st.loading)) await new Promise((r) => setTimeout(r, 1000));
	}
	if (st?.joined !== true) throw new Error('the agent never joined: ' + short(st));
	const T = async (/** @type {string} */ n, /** @type {any} */ a) => {
		const r = await call(B.client, n, a);
		const j = json(r);
		if (r.isError || j.error) console.log('  ' + n + ' answered: ' + short(j));
		return j;
	};
	const close = async () => {
		await bounded(B.client.close().catch(() => {}), 10000);
		try {
			if (B.transport.pid) process.kill(B.transport.pid);
		} catch {}
	};
	return { A, B, T, close };
}

module.exports = { short, near, box, idOf, exportGlb, onHost, firstMesh, hostWithAgent };
