// 98 P1 — the BAKE RECORD's ONE boundary (wire, save, undo: normalize + the newer-build test) and the Statistics
// window's line. ZERO IMPORTS. boot-diet-196: split out of bakeRecordCore.js (which re-exports it) so a page boots
// only this half; the budget, signatures and staleness load with the bake code that uses them.
// The record may carry `probes` (the light-probe grid): additive, so BAKE_VERSION stays.

export const BAKE_VERSION = 1;
const MAX_OBJECTS = 4000;

/** @param {unknown} v @param {number} lo @param {number} hi @param {number} dflt */
function num(v, lo, hi, dflt) {
	const n = Number(v);
	return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
}
/** @param {unknown} v */
function hashOk(v) {
	return typeof v === 'string' && v.length > 0 && v.length <= 128 && /^[\w:.-]+$/.test(v);
}
/** @param {any} m */
function mapOf(m) {
	if (!m || !hashOk(m.hash)) return null;
	return { hash: m.hash, side: Math.round(num(m.side, 1, 8192, 512)), bytes: Math.round(num(m.bytes, 0, 1e9, 0)) };
}

const MAX_PROBES = 65536;
/** @param {unknown} v */
function vec3(v) {
	return Array.isArray(v) && v.length === 3 && v.every((x) => Number.isFinite(Number(x)) && Math.abs(Number(x)) < 1e7) ? v.map(Number) : null;
}
/**
 * The light-probe grid (moving objects take baked light from it): a content hash for the blob and
 * the grid's shape. `off` = the scene shows the bake without it. Unusable = null (no probes).
 * @param {any} p
 */
function probesOf(p) {
	if (!p || typeof p !== 'object' || !hashOk(p.hash)) return null;
	const dims = Array.isArray(p.dims) && p.dims.length === 3 ? p.dims.map((/** @type {unknown} */ d) => Math.round(Number(d))) : null;
	const origin = vec3(p.origin), step = vec3(p.step);
	if (!dims || !origin || !step || dims.some((/** @type {number} */ d) => !(d >= 1 && d <= 4096)) || step.some((x) => x < 0)) return null;
	const count = dims[0] * dims[1] * dims[2];
	if (count > MAX_PROBES) return null;
	return {
		...p,
		hash: p.hash,
		bytes: Math.round(num(p.bytes, 0, 1e9, 0)),
		dims,
		origin,
		step,
		count,
		rays: Math.round(num(p.rays, 0, 1e5, 0)),
		off: p.off === true
	};
}

/**
 * 98-int (old-scene rule): a record from a NEWER build (a higher `v`) keeps its version through our
 * writes, so the "made with a newer version" notice can say so and saving it here does not claim v1.
 * @param {any} raw
 */
export function isNewerBakeRecord(raw) {
	return Number.isFinite(raw?.v) && raw.v > BAKE_VERSION && raw.v < 1000;
}

/**
 * ONE boundary for every record: wire, save, undo. Anything unusable becomes null (= no bake).
 * Unknown fields on the record are KEPT (a newer peer's additions survive our round trip).
 * @param {any} raw @returns {any | null}
 */
export function normalizeBakeRecord(raw) {
	if (!raw || typeof raw !== 'object') return null;
	const full = mapOf(raw.full);
	if (!full) return null;
	const objects = (Array.isArray(raw.objects) ? raw.objects : [])
		.slice(0, MAX_OBJECTS)
		.filter((/** @type {any} */ o) => o && typeof o.uuid === 'string' && o.uuid.length > 0 && o.uuid.length <= 64)
		.map((/** @type {any} */ o) => ({
			...o,
			uuid: o.uuid,
			src: o.src === 'uv1' || o.src === 'uv0' ? o.src : 'auto',
			mode: o.mode === 'ao' ? 'ao' : 'full',
			pad: num(o.pad, 0, 1e6, 0),
			x: num(o.x, 0, 1, 0),
			y: num(o.y, 0, 1, 0),
			s: num(o.s, 0, 1e6, 0),
			ch: o.ch === 3 ? 3 : 2,
			sig: typeof o.sig === 'string' ? o.sig.slice(0, 32) : ''
		}));
	if (!objects.length) return null;
	const intensity = raw.intensity && typeof raw.intensity === 'object' ? raw.intensity : {};
	return {
		...raw,
		v: isNewerBakeRecord(raw) ? Math.floor(raw.v) : BAKE_VERSION,
		full,
		lite: mapOf(raw.lite),
		lightScale: num(raw.lightScale, 0, 1e6, 0),
		intensity: { light: num(intensity.light, 0, 10, 1), ao: num(intensity.ao, 0, 1, 1) },
		objects,
		lightsSig: typeof raw.lightsSig === 'string' ? raw.lightsSig.slice(0, 32) : '',
		bakedAt: num(raw.bakedAt, 0, 1e15, 0),
		changedAt: num(raw.changedAt, 0, 1e15, 0),
		// light probes: additive, so a record without them stays exactly as it was
		...(raw.probes !== undefined ? { probes: probesOf(raw.probes) } : {})
	};
}

/**
 * 78-int PL1 — the Statistics window's "Baked light" line: a bake moves no draw calls or triangles
 * (by design), only texture memory, so the line names what this device actually shows: the atlas
 * side in px, its size in MB (the map this device loaded: the full one, else the small copy), and
 * how many recorded objects carry it here out of how many the bake holds. No record = "none".
 * @param {any} record the normalized bake record (or null)
 * @param {{ map?: string, applied?: number } | null} [shown] bakeShown: 'full' | 'lite' | 'none' + applied count
 * @returns {{ none: true, text: string } | { none: false, text: string, px: number, mb: number, baked: number, shown: number, map: string }}
 */
export function bakedLightLine(record, shown) {
	if (!record || !record.full) return { none: true, text: 'none' };
	const map = shown?.map === 'lite' && record.lite ? 'lite' : 'full';
	const m = record[map];
	const px = Math.round(Number(m.side) || 0);
	const mb = Math.round(((Number(m.bytes) || 0) / 1048576) * 10) / 10;
	const baked = Array.isArray(record.objects) ? record.objects.length : 0;
	const on = shown?.map === 'none' ? 0 : Math.max(0, Math.min(baked, Math.round(Number(shown?.applied) || 0)));
	const mbText = mb >= 0.1 ? mb.toFixed(1) : '< 0.1';
	return { none: false, text: px + ' px · ' + mbText + ' MB · ' + baked + ' baked / ' + on + ' shown', px, mb, baked, shown: on, map };
}
