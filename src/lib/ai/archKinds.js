// A LEAF (imports nothing): create_objects' architecture kinds, testable with no scene.
// 110-arrange (row 14): the Add menu's twelve Architecture items, by name (primitivesCatalog's group). params are
// SIZES only, the variant is the name: walls [length, height, thickness], doors [width, height], windows
// [width, height, sill], stairs [width, steps, rise]. The /create numbers are archGeometry's fromArgs codes (`code`
// at index `at`), so every peer builds the same part; its every number is editable in the Inspector afterwards.
/** @type {Record<string, {type: string, code: number, at: number, sizes: number[]}>} */
export const ARCH_KINDS = {
	Wall: { type: 'Wall', code: 0, at: 3, sizes: [4, 2.8, 0.2] },
	WallDoor: { type: 'Wall', code: 1, at: 3, sizes: [4, 2.8, 0.2] },
	WallWindows: { type: 'Wall', code: 2, at: 3, sizes: [4, 2.8, 0.2] },
	WallDoorWindows: { type: 'Wall', code: 3, at: 3, sizes: [6, 2.8, 0.2] },
	Door: { type: 'Door', code: 0, at: 2, sizes: [1, 2.1] },
	DoubleDoor: { type: 'Door', code: 1, at: 2, sizes: [2, 2.1] },
	Window: { type: 'Window', code: 0, at: 3, sizes: [1.2, 1.2, 0.9] },
	CasementWindow: { type: 'Window', code: 1, at: 3, sizes: [1.2, 1.2, 0.9] },
	Staircase: { type: 'Staircase', code: 0, at: 0, sizes: [1, 14, 0.18] },
	StairsL: { type: 'Staircase', code: 1, at: 0, sizes: [1, 14, 0.18] },
	StairsU: { type: 'Staircase', code: 2, at: 0, sizes: [1, 15, 0.18] },
	StairsSpiral: { type: 'Staircase', code: 3, at: 0, sizes: [1, 16, 0.18] },
	// gaps-kits: the Add menu's Props (arch/propGeometry.js fromArgs). `at` -1: `args` lays the numbers out
	Room: { type: 'Room', code: 1, at: -1, sizes: [5, 4, 2.8] },
	Mannequin: { type: 'Mannequin', code: 0, at: -1, sizes: [1.75] },
	Beaker: { type: 'LabGlass', code: 0, at: -1, sizes: [0.15] },
	Flask: { type: 'LabGlass', code: 1, at: -1, sizes: [0.2] },
	TestTube: { type: 'LabGlass', code: 2, at: -1, sizes: [0.15] },
	MeasuringCylinder: { type: 'LabGlass', code: 3, at: -1, sizes: [0.25] },
	TubeRack: { type: 'LabGlass', code: 4, at: -1, sizes: [0.15] },
	Burner: { type: 'LabGlass', code: 5, at: -1, sizes: [0.18] },
	Cyclorama: { type: 'Cyclorama', code: 0, at: -1, sizes: [8, 6, 4, 1.5] },
	NeonTube: { type: 'NeonTube', code: 0, at: -1, sizes: [1.5] }
};

/** a prop kind's /create numbers from its sizes @param {{type: string, code: number}} k @param {number[]} s */
function propArgs(k, s) {
	if (k.type === 'Room') return [s[0], s[1], s[2], k.code];
	if (k.type === 'Mannequin') return [s[0], k.code];
	if (k.type === 'LabGlass') return [k.code, s[0]];
	if (k.type === 'NeonTube') return [k.code, s[0]];
	return s;
}

/**
 * The `/create` command for an architecture kind, or an error. A window's sill may be 0; every other size is > 0.
 * @param {string} kind a key of ARCH_KINDS @param {any} params @returns {{command: string} | {error: string}}
 */
export function archCommand(kind, params) {
	const k = ARCH_KINDS[kind];
	if (params !== undefined && !Array.isArray(params)) return { error: 'params: the sizes, e.g. a wall [length, height, thickness]' };
	const given = params ?? [];
	if (given.length > k.sizes.length) return { error: 'params: ' + kind + ' takes ' + k.sizes.length + ' sizes (' + ARCH_SIZE_WORDS[k.type] + ')' };
	const sizes = k.sizes.map((d, i) => (given[i] === undefined ? d : given[i]));
	const bad = sizes.findIndex((v, i) => typeof v !== 'number' || !Number.isFinite(v) || v < 0 || (v === 0 && !(k.type === 'Window' && i === 2)) || v > 1000);
	if (bad >= 0) return { error: 'params[' + bad + '] = ' + JSON.stringify(sizes[bad]) + ': ' + kind + ' sizes are ' + ARCH_SIZE_WORDS[k.type] + ', positive metres' };
	const args = k.at === -1 ? propArgs(k, sizes) : k.at === 0 ? [k.code, ...sizes] : [...sizes.slice(0, k.at), k.code];
	return { command: '/create ' + k.type + ' ' + args.join(' ') };
}
/** @type {Record<string, string>} */
const ARCH_SIZE_WORDS = {
	Wall: 'length, height, thickness',
	Door: 'width, height',
	Window: 'width, height, sill',
	Staircase: 'width, steps, rise',
	Room: 'width, depth, height',
	Mannequin: 'height',
	LabGlass: 'height',
	Cyclorama: 'width, depth, height, curve radius',
	NeonTube: 'length'
};
/** an architecture kind's key whatever its case @param {any} raw @returns {string | null} */
export const archKindOf = (raw) => (typeof raw === 'string' ? (Object.keys(ARCH_KINDS).find((k) => k.toLowerCase() === raw.trim().toLowerCase()) ?? null) : null);
