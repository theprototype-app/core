// 98 P1 — the BAKE RECORD (scene data) and the per-tier BAKE BUDGET. Imports only the record's boot half
// (bakeRecord.js, boot-diet-196: normalize + the Statistics line, what a page boots), re-exported here.
//
// The record is the whole of what a bake leaves in a scene: two Explorer content hashes (the
// atlas PNG and its phone / Quest copy) and, per baked object, where it sits in the atlas and how
// its lightmap UVs are rebuilt. It replicates latest-wins (`scenebake`), saves in the .tpscene as
// `bake` (absent when there is none, so an old scene and a scene saved without a bake are
// byte-identical to what 1.62 wrote) and undoes as ONE `bake` history step. The pixels ride the
// content-hash push / pull every other scene asset uses.

export { BAKE_VERSION, isNewerBakeRecord, normalizeBakeRecord, bakedLightLine } from './bakeRecord.js';

/**
 * PER-TIER BUDGET. `atlas` = the side baked on this device; `rays` per texel; `timeCapMs` = the
 * bake stops sampling (and keeps what it has) past this; `maxDensity` texels per world metre;
 * `downloadBytes` = the most a device of this tier fetches for baked maps (it takes the full map
 * when it fits, else the small copy, else shows the scene unbaked with a note); `maxSide` = the
 * largest map it will put on its GPU.
 */
export const BAKE_TIERS = Object.freeze({
	pc: Object.freeze({ atlas: 1024, maxAtlas: 2048, rays: 64, timeCapMs: 120000, maxDensity: 64, workers: 4, downloadBytes: 16 * 1024 * 1024, maxSide: 2048 }),
	phone: Object.freeze({ atlas: 512, maxAtlas: 1024, rays: 32, timeCapMs: 60000, maxDensity: 32, workers: 2, downloadBytes: 2 * 1024 * 1024, maxSide: 1024 }),
	quest: Object.freeze({ atlas: 512, maxAtlas: 512, rays: 24, timeCapMs: 45000, maxDensity: 24, workers: 2, downloadBytes: 1024 * 1024, maxSide: 512 })
});
/**
 * LIGHT PROBES per tier (moving objects take baked light from a grid baked in the same run): rays
 * per probe, the most probes, the spacing it starts from (metres; it grows until the grid fits),
 * and the most time the probe step may take (past it the bake keeps no probes, with a note).
 */
export const PROBE_TIERS = Object.freeze({
	pc: Object.freeze({ rays: 256, maxProbes: 4096, spacing: 1, timeCapMs: 30000 }),
	phone: Object.freeze({ rays: 128, maxProbes: 2048, spacing: 1.5, timeCapMs: 20000 }),
	quest: Object.freeze({ rays: 96, maxProbes: 1024, spacing: 2, timeCapMs: 15000 })
});

/** the small copy every bake also writes, for phones and Quest */
export const LITE_SIDE = 512;

export const BAKE_QUALITIES = /** @type {const} */ (['draft', 'normal', 'high']);

/** @param {{ quest?: boolean, phone?: boolean }} d @returns {'pc' | 'phone' | 'quest'} */
export function bakeTierOf(d) {
	return d?.quest ? 'quest' : d?.phone ? 'phone' : 'pc';
}

/**
 * The settings a bake runs with on this tier at this quality.
 * @param {'pc' | 'phone' | 'quest'} tier @param {string} [quality] @param {number} [cores] navigator.hardwareConcurrency
 */
export function bakeBudget(tier, quality = 'normal', cores = 4) {
	const t = BAKE_TIERS[tier] ?? BAKE_TIERS.pc;
	const q = BAKE_QUALITIES.includes(/** @type {any} */ (quality)) ? quality : 'normal';
	const atlas = q === 'draft' ? Math.max(256, t.atlas / 2) : q === 'high' ? Math.min(t.maxAtlas, t.atlas * 2) : t.atlas;
	const rays = q === 'draft' ? Math.max(8, t.rays / 2) : q === 'high' ? t.rays * 2 : t.rays;
	const workers = Math.max(1, Math.min(t.workers, Math.floor(Number(cores) || 2) - 1 || 1));
	// pad in FULL texels so the small copy still has >= 1 texel between charts
	const pad = Math.max(2, Math.ceil((2 * atlas) / LITE_SIDE));
	const p = PROBE_TIERS[tier] ?? PROBE_TIERS.pc;
	const probeRays = q === 'draft' ? Math.max(32, p.rays / 2) : q === 'high' ? p.rays * 2 : p.rays;
	const probes = { rays: /** @type {number} */ (probeRays), maxProbes: /** @type {number} */ (p.maxProbes), spacing: /** @type {number} */ (p.spacing), timeCapMs: /** @type {number} */ (p.timeCapMs) };
	return { tier, quality: q, atlas, rays, timeCapMs: t.timeCapMs, maxDensity: t.maxDensity, workers, pad, probes };
}

/**
 * 98-int (device-lab-3, HONOR + Templates ▸ Tavern interior, 361 objects): "the scene does not fit one lightmap" left the
 * person with no next step. Say what to do instead, by what THIS device can still try.
 * @param {string} message the bake's error @param {string} tier pc | phone | quest @param {string} [quality]
 */
export function bakeErrorText(message, tier, quality = 'normal') {
	if (!/does not fit one lightmap/.test(String(message))) return String(message);
	const t = BAKE_TIERS[/** @type {'pc'|'phone'|'quest'} */ (tier)] ?? BAKE_TIERS.pc;
	const bigger = quality !== 'high' && t.maxAtlas > t.atlas;
	const steps = [];
	if (bigger) steps.push('pick Quality ▸ High (a bigger lightmap) and bake again');
	if (tier !== 'pc') steps.push('bake on a computer in this session, so this device then shows the baked light too');
	else if (!bigger) steps.push('use fewer, larger objects (join small pieces together)');
	return 'Too many objects for one lightmap on this device. To bake it, ' + steps.join(', or ') + '.';
}

/** a short stable hash of a string (FNV-1a, hex) @param {string} s */
export function shortHash(s) {
	let h = 0x811c9dc5;
	for (let i = 0; i < s.length; i++) {
		h ^= s.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return (h >>> 0).toString(16).padStart(8, '0');
}

/**
 * An object's bake signature: its world matrix (to the millimetre / 0.001) and its vertex count.
 * Moving, turning, scaling or reshaping a baked object changes it — that is the stale chip.
 * @param {ArrayLike<number>} matrixWorld 16 floats @param {number} vertexCount
 */
export function objectSig(matrixWorld, vertexCount) {
	let s = String(vertexCount);
	for (let i = 0; i < 16; i++) s += ',' + Math.round(Number(matrixWorld[i]) * 1000);
	return shortHash(s);
}

/** the lights' signature (every BakeLight field, rounded) @param {any[]} lights */
export function lightsSig(lights) {
	return shortHash(
		(lights ?? [])
			.map((l) => Object.keys(l).sort().map((k) => k + ':' + (typeof l[k] === 'number' ? Math.round(l[k] * 1000) : l[k])).join(','))
			.join(';')
	);
}

/**
 * Is the bake stale? `sigs` maps uuid -> the object's current signature (missing = deleted).
 * @param {any} record @param {Map<string, string>} sigs @param {string} [lightsNow]
 * @returns {{ stale: boolean, moved: string[], missing: string[], lights: boolean }}
 */
export function staleOf(record, sigs, lightsNow) {
	/** @type {string[]} */ const moved = [];
	/** @type {string[]} */ const missing = [];
	if (!record) return { stale: false, moved, missing, lights: false };
	for (const o of record.objects) {
		const now = sigs.get(o.uuid);
		if (now === undefined) missing.push(o.uuid);
		else if (o.sig && now !== o.sig) moved.push(o.uuid);
	}
	const lights = !!(lightsNow && record.lightsSig && lightsNow !== record.lightsSig);
	return { stale: moved.length > 0 || missing.length > 0 || lights, moved, missing, lights };
}

/**
 * Which copy of the maps this device loads: the full map when it fits the tier's download and
 * side budget, else the small copy, else none (the scene shows unbaked, with a note).
 * @param {any} record @param {'pc' | 'phone' | 'quest'} tier @returns {'full' | 'lite' | null}
 */
export function mapChoice(record, tier) {
	if (!record?.full) return null;
	const t = BAKE_TIERS[tier] ?? BAKE_TIERS.pc;
	const fits = (/** @type {any} */ m) => m && m.side <= t.maxSide && (!m.bytes || m.bytes <= t.downloadBytes);
	if (fits(record.full)) return 'full';
	if (fits(record.lite)) return 'lite';
	return null;
}
