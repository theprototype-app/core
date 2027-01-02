// COMMUNITY LIBRARY, BUNDLE FORMAT 1 (`.tpkit`). The one file that opens, checks, measures and packs a kit.
//
//   readBundle(bytes)      -> Promise<{ok, files: Map<path, Uint8Array>, problems}>   the ONLY door for kit bytes
//   buildBundle(draft)     -> Promise<{files: Map<path, Uint8Array>, manifest, bytes}> `bytes` is the .tpkit file
//   validateBundle(files)  -> Promise<{ok, manifest, problems: [{rule, where, text}]}>
//   bundleDigest(files)    -> Promise<'sha256-<base64url>'>
//   scanBundle(files)      -> [{rule, severity: 'block' | 'warn', where, excerpt}]
//   summarize(manifest)    -> {nodes, panels, objects, assets, bytes, needs}
//
// A .tpkit is the SAME ZIP FAMILY as a .tpscene and a .tp: written by fflate `zipSync(files, {level: 6})`,
// unpacked by fflate, `session.json` in the scene file's shape and `assets/<sha256>.<ext>` +
// `assets/index.json` exactly as a scene file holds them, plus `bundle.json`. There is no second zip
// machinery here: readBundle is a strict check of the zip's directory IN FRONT of fflate's inflate.
//
// A LEAF: its one import is fflate (the zip library the scene and project files use). No DOM, no stores,
// no app imports. It uses only what a browser, a Worker and Node 18+ all have (crypto.subtle,
// TextDecoder, atob), which is why four of the six functions are async.
// The community Worker vendors this file byte for byte (with fflate); do not add another import.
//
// `validateBundle` returns a manifest whose `contents` is RECOMPUTED from the files (and refuses a
// bundle.json that says something else), so `summarize(validateBundle(files).manifest)` never shows a
// number the author typed.

import { inflateSync, zipSync } from 'fflate';

export const BUNDLE_FORMAT = 1;

const MB = 1024 * 1024;

/** Every size cap of format 1. Checked on declared sizes first, then held while inflating. */
export const LIMITS = Object.freeze({
	zipBytes: 25 * MB,
	entries: 400,
	unpackedBytes: 60 * MB,
	manifestBytes: 256 * 1024,
	readmeChars: 20_000,
	readmeBytes: 80_000,
	sceneBytes: 30 * MB, // part.json / session.json
	indexBytes: 256 * 1024, // assets/index.json
	nodeBytes: 100_000,
	nodes: 60,
	panelBytes: 256 * 1024,
	panels: 40,
	assetBytes: 25 * MB,
	imageSide: 4096,
	glbJsonBytes: 4 * MB,
	glbNodes: 20_000,
	glbMeshes: 2_000,
	glbMaterials: 500,
	glbAnimations: 200,
	glbAccessors: 20_000,
	glbBufferViews: 20_000,
	glbTextures: 500,
	ktx2Levels: 13,
	ktx2UnpackedBytes: 128 * MB,
	inlinePictureChars: 256 * 1024,
	audioSeconds: 600,
	jsonDepth: 200,
	jsonValues: 2_000_000
});

export const KINDS = Object.freeze(['node', 'system', 'scene']);
export const LICENSES = Object.freeze(['CC0-1.0', 'CC-BY-4.0', 'MIT']);
export const ASSET_EXTS = Object.freeze(['png', 'jpg', 'webp', 'ktx2', 'glb', 'ogg', 'mp3', 'wav']);

/** The lib prefix of every published node: `by-<handle>-<itemId>/<name>`. std and My nodes refuse it. */
export const COMMUNITY_LIB_PREFIX = 'by-';

/** @param {unknown} lib is this a community library id (or a pin `lib@version` of one)? */
export const isCommunityLib = (lib) => typeof lib === 'string' && lib.startsWith(COMMUNITY_LIB_PREFIX);

const ITEM_ID = /^[a-z0-9]{1,40}$/;
const NODE_NAME = '[a-z][a-z0-9-]{0,63}';
const SEMVER = '(?:0|[1-9]\\d{0,5})\\.(?:0|[1-9]\\d{0,5})\\.(?:0|[1-9]\\d{0,5})';
const SEMVER_RE = new RegExp('^' + SEMVER + '$');
const HASH_STAMP = /^sha256-[A-Za-z0-9_-]{43}$/;

/**
 * The fixed lib id of one node of a listing. The handle is folded to what a lib id may hold; it is
 * display only (identity is listing id + digest), and the listing id keeps two authors apart.
 * @param {string} handle @param {string} item @param {string} name
 */
export function communityLib(handle, item, name) {
	const h = String(handle ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'someone';
	return `${COMMUNITY_LIB_PREFIX}${h}-${item}/${name}`;
}

/** The exact names a bundle may hold. Anything else is refused by the reader. `cap` = bytes. */
const PATHS = [
	{ type: 'manifest', re: /^bundle\.json$/, cap: LIMITS.manifestBytes },
	{ type: 'readme', re: /^README\.md$/, cap: LIMITS.readmeBytes },
	{ type: 'part', re: /^part\.json$/, cap: LIMITS.sceneBytes },
	{ type: 'session', re: /^session\.json$/, cap: LIMITS.sceneBytes },
	{ type: 'node', re: new RegExp(`^nodes/(${NODE_NAME})@(${SEMVER})\\.js$`), cap: LIMITS.nodeBytes },
	{ type: 'panel', re: /^panels\/([A-Za-z0-9_-]{1,64})\.json$/, cap: LIMITS.panelBytes },
	{ type: 'index', re: /^assets\/index\.json$/, cap: LIMITS.indexBytes },
	{ type: 'asset', re: new RegExp(`^assets/([0-9a-f]{64})\\.(${ASSET_EXTS.join('|')})$`), cap: LIMITS.assetBytes }
];

/** @param {string} path @returns {{type: string, cap: number, m: RegExpExecArray} | null} */
export function bundlePath(path) {
	if (typeof path !== 'string' || path.length > 120) return null;
	for (const p of PATHS) {
		const m = p.re.exec(path);
		if (m) return { type: p.type, cap: p.cap, m };
	}
	return null;
}

/**
 * PACKING IS AN ALLOW-LIST. Every top-level key of a scene file has a verdict here ('pack' travels,
 * 'drop' is left out at pack time and refused at install); tests/unit/bundleCore.test.js compares
 * `scene` with the scene field table (src/lib/format/sceneFields.js), so a new save field is red
 * until someone gives it a verdict. `part`, `panel`, `index` and `manifest` list the only keys those
 * files may hold. `never` names keys that do not travel at ANY depth of part.json / session.json /
 * a panel, whatever the tables say.
 */
export const PACK_FIELDS = Object.freeze({
	scene: Object.freeze({
		id: 'drop', name: 'pack', createdAt: 'drop', format: 'pack', formatMinor: 'pack', appVersion: 'pack',
		gameId: 'drop', parentGameId: 'drop', template: 'drop', count: 'pack', thumbnail: 'drop',
		objects: 'pack', animated: 'pack', animations: 'pack', graphs: 'pack', nodeDefs: 'drop', seed: 'pack',
		nodeLibrary: 'drop', // node code travels as nodes/<name>@<ver>.js, once
		nodes: 'drop', edges: 'drop', shaderGraphs: 'pack', annotations: 'drop', joints: 'pack', post: 'pack',
		environment: 'pack', physics: 'pack', music: 'pack', soundEdits: 'pack', bake: 'pack', embed: 'drop',
		transport: 'pack', patch: 'drop', modules: 'pack', hud: 'pack', game: 'pack', sequences: 'pack',
		scenePanels: 'drop', // panels travel as panels/<id>.json, without values
		chats: 'drop', chatRefs: 'drop', camera: 'pack', workspace: 'drop', flowViews: 'drop', chat: 'drop',
		library: 'drop', sharedGeometries: 'pack', sharedPictures: 'pack'
	}),
	part: Object.freeze(['format', 'formatMinor', 'appVersion', 'objects', 'animated', 'animations', 'graphs', 'shaderGraphs', 'joints', 'soundEdits', 'sequences', 'sharedGeometries', 'sharedPictures']),
	panel: Object.freeze(['id', 'spec', 'script']),
	index: Object.freeze(['hash', 'name', 'kind', 'file']),
	manifest: Object.freeze(['format', 'item', 'owner', 'kind', 'name', 'slug', 'version', 'summary', 'tags', 'license', 'credits', 'appVersion', 'contents', 'needs', 'modules']),
	never: Object.freeze([
		'values', 'panelsMine', 'mineHashes', 'peers', 'peerId', 'chat', 'chats', 'chatRefs', 'notes', 'annotations', 'authorKey',
		'aiChats', 'grants', 'invite', 'invites', 'rejoin', 'rejoinTicket', 'undo', 'history', 'versions', 'cloudId', 'cloudSaveId',
		'roomId', 'prefs', 'preferences', 'workspace', 'nodeLibrary', 'scenePanels', 'library'
	])
});

/**
 * THE URL-BEARING FIELDS of the scene format: a value under one of these keys, at any depth, must be
 * empty, an `assets/<sha256>.<ext>` of the same zip, or a small inline picture. Any OTHER string that
 * starts like a URL is refused too (see urlProblem), so this table is the second lock, not the only
 * one; the unit test greps the app for new `...Url` / `...Src` save fields and is red until one is listed.
 */
export const URL_FIELDS = Object.freeze([
	'url', 'uri', 'src', 'href', 'link', 'file', 'image', 'poster', 'source', 'sourceUrl', 'modelUrl', 'audioUrl', 'videoUrl',
	'imageUrl', 'textureUrl', 'hdriUrl', 'skyUrl', 'thumbUrl', 'iconUrl', 'dataUrl', 'mapDataUrl', 'normalMapDataUrl', 'thumbnail'
]);

/** Keys whose value is code: a `//` there is a comment, so only what the value STARTS with is read as a link. */
const CODE_KEYS = new Set(['code', 'script', 'body', 'expr', 'expression', 'glsl', 'wgsl', 'vertex', 'fragment', 'vertexShader', 'fragmentShader']);
const URL_KEYS = new Set(URL_FIELDS.map((k) => k.toLowerCase()));
const NEVER_KEYS = new Set(PACK_FIELDS.never);
const isUrlKey = (/** @type {string} */ key) => URL_KEYS.has(key.toLowerCase()) || /(?:url|uri|src|href)$/i.test(key);
const INLINE_PICTURE = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/;
const INLINE_TYPES = /** @type {Record<string, 'png' | 'jpg' | 'webp'>} */ ({ png: 'png', jpeg: 'jpg', webp: 'webp' });
const ASSET_REF = /^assets\/[0-9a-f]{64}\.[a-z0-9]{2,4}$/;
// a browser drops tabs and line ends inside a URL, reads `\` as `/` and skips leading spaces and controls
const URL_START = /^[\s\u0000-\u001f]*(?:[a-z][a-z0-9+.-]{1,15}:\/\/|\/\/|(?:data|javascript|vbscript|blob|file|mailto|about|ws|wss|http|https|ftp):)/i;
const URL_INSIDE = /(?:^|[^a-z0-9])(?:[a-z][a-z0-9+.-]{1,15}:)?\/\/|(?:^|[^a-z0-9])(?:javascript|vbscript|https?|wss?|ftp):|(?:^|[^a-z0-9])data:[a-z]{1,20}\/|url\(/i;
const LINK = 'a link or a data: URL (only files inside the kit and small inline pictures may be referenced)';

/** @param {string} value @returns {string} '' when the value is a small inline picture whose first bytes are its type */
function inlinePictureProblem(value) {
	const m = INLINE_PICTURE.exec(value);
	if (!m) return LINK;
	if (value.length > LIMITS.inlinePictureChars) return 'an inline picture over 256 KB';
	let bytes;
	try {
		const raw = atob(m[2]);
		bytes = new Uint8Array(raw.length);
		for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
	} catch {
		return LINK;
	}
	const size = imageSize(bytes, INLINE_TYPES[m[1]]);
	if (!size || size.w < 1 || size.h < 1 || size.w > LIMITS.imageSide || size.h > LIMITS.imageSide) return 'an inline picture that is not the picture type it names';
	return '';
}

/**
 * Is this string a way out of the kit? Under a code key only the start is read. Anywhere else a link
 * is refused wherever it sits in the text (`see https://...`, `url(...)`, a markdown or HTML form),
 * with tabs and line ends dropped and `\` read as `/` first, as a browser does. A key is checked the
 * same way by the caller (pass it as the value with key '').
 * @param {string} key @param {string} value @returns {string} '' when fine, else why not
 */
export function urlProblem(key, value) {
	if (typeof value !== 'string' || value === '') return '';
	if (/^[\s\u0000-\u001f]*data:image\//i.test(value)) return inlinePictureProblem(value);
	const flat = /[\t\n\r\\]/.test(value) ? value.replace(/[\t\n\r]/g, '').replace(/\\/g, '/') : value;
	if (CODE_KEYS.has(key)) return URL_START.test(flat) && !/^\s*\/\//.test(value) ? LINK : '';
	if (URL_START.test(flat) || URL_INSIDE.test(flat)) return LINK;
	if (isUrlKey(key)) {
		// a hash record ({kind: 'asset', hash}) is an object, not a string; a string here names a file
		if (ASSET_REF.test(value)) return '';
		if (/[/\\:]/.test(value)) return 'a file reference that is not an assets/<hash> file of this kit';
	}
	return '';
}

/** Bidi controls, zero-width characters and other invisibles that can make text read as something else. */
const HIDDEN_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff\ufff9-\ufffb]/;
const HIDDEN_CHARS_G = new RegExp(HIDDEN_CHARS.source, 'g');

/** @param {unknown} s */
export const hasHiddenChars = (s) => typeof s === 'string' && HIDDEN_CHARS.test(s);
/** @param {unknown} s the text without bidi, zero-width and control characters (pack time) */
export const stripHiddenChars = (s) => plainText(s).replace(HIDDEN_CHARS_G, '');
/** Text from a value that came out of a file: a string or a number, never an object's own idea of its text. @param {any} v */
function plainText(v) {
	return typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : '';
}

/**
 * THE LICENCE MATRIX: may an asset under `asset` travel in a kit under `kit`?
 *   'ok'     CC0 goes into anything
 *   'credit' CC-BY goes into a CC-BY kit, with a credit line
 *   'ask'    no known licence: the person's own tick ("I made these or have the right to share them")
 *   'block'  everything else
 * @param {unknown} asset @param {unknown} kit @returns {'ok' | 'credit' | 'ask' | 'block'}
 */
export function licenseVerdict(asset, kit) {
	if (!LICENSES.includes(/** @type {any} */ (kit))) return 'block';
	if (asset === undefined || asset === null || asset === '') return 'ask';
	const a = plainText(asset).trim().toUpperCase().replace(/[\s_]+/g, '-');
	if (a === 'CC0' || a === 'CC0-1.0' || a === 'PUBLIC-DOMAIN') return 'ok';
	if ((a === 'CC-BY' || a === 'CC-BY-4.0') && kit === 'CC-BY-4.0') return 'credit';
	return 'block';
}

/** The credit lines a kit owes, made from its assets' licence fields. @param {any[]} assets @param {string} kit */
export function creditLines(assets, kit) {
	/** @type {string[]} */
	const out = [];
	for (const a of assets ?? []) {
		if (licenseVerdict(a?.license, kit) !== 'credit') continue;
		const line = `${stripHiddenChars(a.source || 'asset ' + plainText(a.hash).slice(0, 8)).slice(0, 280)} (CC-BY-4.0)`;
		if (!out.includes(line)) out.push(line);
	}
	return out;
}

// ---------- bytes, hashes ----------

const enc = new TextEncoder();
/** @param {Uint8Array} b @returns {string | null} strict UTF-8, null when the bytes are not */
function utf8(b) {
	try {
		return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b);
	} catch {
		return null;
	}
}
/** @param {Uint8Array} b */
async function sha256Bytes(b) {
	return new Uint8Array(await crypto.subtle.digest('SHA-256', b.slice()));
}
/** @param {Uint8Array} b */
const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
/** @param {Uint8Array} b */
function base64url(b) {
	const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
	let s = '';
	for (let i = 0; i < b.length; i += 3) {
		const n = (b[i] << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
		s += A[n >> 18] + A[(n >> 12) & 63] + (i + 1 < b.length ? A[(n >> 6) & 63] : '') + (i + 2 < b.length ? A[n & 63] : '');
	}
	return s;
}
/** @param {Uint8Array} b lower-case hex, the name of an asset file */
export const sha256Hex = async (b) => hex(await sha256Bytes(b));
/** The stamp of a piece of code or text (`sha256-<base64url>`), the same value as the node library's `hashOf`.
 * @param {Uint8Array | string} b */
export const hashStamp = async (b) => 'sha256-' + base64url(await sha256Bytes(typeof b === 'string' ? enc.encode(b) : b));

/**
 * THE DIGEST of a bundle: SHA-256 over the lines `path\nsha256hex(bytes)\n` of every entry, sorted by
 * path (the module-integrity scheme), written `sha256-<base64url>`. It is over content, so the same
 * files zipped again give the same digest.
 * @param {Map<string, Uint8Array>} files @returns {Promise<string>} '' when `files` is not a bundle's file map
 */
export async function bundleDigest(files) {
	if (!(files instanceof Map) || !files.size) return '';
	let text = '';
	for (const path of [...files.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
		const bytes = files.get(path);
		if (!bundlePath(path) || !(bytes instanceof Uint8Array)) return '';
		text += path + '\n' + (await sha256Hex(bytes)) + '\n';
	}
	return hashStamp(text);
}

// ---------- the reader ----------

let crcTable = /** @type {Uint32Array | null} */ (null);
/** @param {Uint8Array} b */
function crc32(b) {
	if (!crcTable) {
		crcTable = new Uint32Array(256);
		for (let n = 0; n < 256; n++) {
			let c = n;
			for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
			crcTable[n] = c >>> 0;
		}
	}
	let c = 0xffffffff;
	for (let i = 0; i < b.length; i++) c = crcTable[(c ^ b[i]) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

/**
 * THE ONLY WAY KIT BYTES ARE OPENED: a strict check of the zip's directory, then fflate's inflate (the
 * one the scene and project files are read with). The check refuses, with nothing handed out: an
 * archive over the caps, zip64, encryption, more than one disk, a comment, an extra field or bytes
 * that belong to no entry, a name outside the exact patterns (so no `..`, absolute path, backslash or
 * directory entry), duplicate names and names that differ only by case or Unicode form, a method other
 * than store / deflate and a local header that disagrees with the directory. After fflate: an entry
 * whose inflated size is not exactly its declared size (the output buffer is the declared size plus
 * one byte, itself under the per-type cap, so a bomb cannot grow) and a wrong CRC.
 * @param {Uint8Array | ArrayBuffer} input
 * @returns {Promise<{ok: boolean, files: Map<string, Uint8Array>, problems: {rule: string, where: string, text: string}[]}>}
 */
export async function readBundle(input) {
	/** @type {Map<string, Uint8Array>} */
	const none = new Map();
	/** @param {string} rule @param {string} text @param {string} [where] */
	const no = (rule, text, where = '') => ({ ok: false, files: none, problems: [{ rule, where, text }] });
	const bytes = input instanceof Uint8Array ? input : input instanceof ArrayBuffer ? new Uint8Array(input) : null;
	if (!bytes) return no('zip.bytes', 'This is not a kit file.');
	if (bytes.length > LIMITS.zipBytes) return no('zip.size', 'The kit file is larger than 25 MB.');
	if (bytes.length < 22) return no('zip.shape', 'This is not a kit file.');
	const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const u16 = (/** @type {number} */ o) => dv.getUint16(o, true);
	const u32 = (/** @type {number} */ o) => dv.getUint32(o, true);
	// the end record sits exactly at the end: no comment, nothing after it
	const eocd = bytes.length - 22;
	if (u32(eocd) !== 0x06054b50 || u16(eocd + 20) !== 0) return no('zip.shape', 'The kit file does not end as a plain zip does (a comment or extra bytes).');
	if (eocd >= 20 && u32(eocd - 20) === 0x07064b50) return no('zip.zip64', 'Zip64 archives are not accepted.');
	const count = u16(eocd + 10);
	const cdSize = u32(eocd + 12);
	const cdAt = u32(eocd + 16);
	if (u16(eocd + 4) !== 0 || u16(eocd + 6) !== 0 || u16(eocd + 8) !== count) return no('zip.disks', 'Archives split over several disks are not accepted.');
	if (count === 0xffff || cdSize === 0xffffffff || cdAt === 0xffffffff) return no('zip.zip64', 'Zip64 archives are not accepted.');
	if (count > LIMITS.entries) return no('zip.entries', `A kit holds at most ${LIMITS.entries} files.`);
	if (count === 0) return no('zip.empty', 'The kit file is empty.');
	if (cdAt + cdSize !== eocd) return no('zip.shape', 'The kit file has bytes that belong to no entry.');

	/** @type {{name: string, type: string, method: number, crc: number, comp: number, size: number, at: number, nameBytes: Uint8Array}[]} */
	const entries = [];
	const seen = new Set();
	const folded = new Set();
	let total = 0;
	let p = cdAt;
	for (let i = 0; i < count; i++) {
		if (p + 46 > eocd || u32(p) !== 0x02014b50) return no('zip.shape', 'The kit file has a broken directory.');
		const flags = u16(p + 8);
		const method = u16(p + 10);
		const crc = u32(p + 16);
		const comp = u32(p + 20);
		const size = u32(p + 24);
		const nameLen = u16(p + 28);
		const extraLen = u16(p + 30);
		const commentLen = u16(p + 32);
		const at = u32(p + 42);
		const next = p + 46 + nameLen + extraLen + commentLen;
		if (next > eocd) return no('zip.shape', 'The kit file has a broken directory.');
		const nameBytes = bytes.subarray(p + 46, p + 46 + nameLen);
		// names are ASCII by the patterns; a name is shown escaped so a control character cannot dress it up
		const name = Array.from(nameBytes, (c) => (c >= 0x20 && c < 0x7f ? String.fromCharCode(c) : '\\x' + c.toString(16).padStart(2, '0'))).join('');
		const where = name.slice(0, 120);
		if (flags & 1 || flags & 0x40 || flags & 0x2000) return no('zip.encrypted', 'Encrypted archives are not accepted.', where);
		if (flags & ~0x0806) return no('zip.flags', 'This zip uses a feature kits do not accept (a streamed entry).', where);
		if (comp === 0xffffffff || size === 0xffffffff || at === 0xffffffff || u16(p + 34) === 0xffff) return no('zip.zip64', 'Zip64 archives are not accepted.', where);
		if (u16(p + 34) !== 0) return no('zip.disks', 'Archives split over several disks are not accepted.', where);
		for (let e = p + 46 + nameLen; e + 4 <= p + 46 + nameLen + extraLen; e += 4 + u16(e + 2)) if (u16(e) === 0x0001) return no('zip.zip64', 'Zip64 archives are not accepted.', where);
		// the app's zip writer writes neither: an extra field can rename an entry for another tool
		if (extraLen !== 0 || commentLen !== 0) return no('zip.extra', 'This zip carries extra fields or entry comments, which kits do not accept.', where);
		const kind = bundlePath(name);
		if (!kind) return no('zip.name', 'A kit cannot hold a file with this name.', where);
		const fold = name.normalize('NFKC').toLowerCase();
		if (seen.has(name)) return no('zip.duplicate', 'The kit holds two files with the same name.', where);
		if (folded.has(fold)) return no('zip.twin', 'The kit holds two files whose names differ only by upper and lower case.', where);
		seen.add(name);
		folded.add(fold);
		if (method !== 0 && method !== 8) return no('zip.method', 'This zip uses a compression kits do not accept.', where);
		if (size > kind.cap) return no('zip.cap', 'This file is larger than a kit allows for its kind.', where);
		if (method === 0 && comp !== size) return no('zip.sizes', 'A stored file whose two sizes differ.', where);
		total += size;
		if (total > LIMITS.unpackedBytes) return no('zip.unpacked', 'The kit unpacks to more than 60 MB.', where);
		entries.push({ name, type: kind.type, method, crc, comp, size, at, nameBytes });
		p = next;
	}
	if (p !== eocd) return no('zip.shape', 'The kit file has a broken directory.');

	// the entries tile the file from byte 0 to the directory: nothing hidden, nothing shared
	const order = [...entries].sort((a, b) => a.at - b.at);
	let expect = 0;
	/** @type {Map<string, number>} */
	const dataAt = new Map();
	for (const e of order) {
		const where = e.name;
		if (e.at !== expect || e.at + 30 > cdAt || u32(e.at) !== 0x04034b50) return no('zip.shape', 'The kit file has bytes that belong to no entry.', where);
		const nameLen = u16(e.at + 26);
		if (u16(e.at + 28) !== 0) return no('zip.extra', 'This zip carries extra fields or entry comments, which kits do not accept.', where);
		const start = e.at + 30 + nameLen;
		const same =
			u16(e.at + 6) === (u16(e.at + 6) & 0x0806) && u16(e.at + 8) === e.method && u32(e.at + 14) === e.crc && u32(e.at + 18) === e.comp &&
			u32(e.at + 22) === e.size && nameLen === e.nameBytes.length && e.nameBytes.every((c, i) => bytes[e.at + 30 + i] === c);
		if (!same) return no('zip.local', 'A file header disagrees with the directory.', where);
		if (start + e.comp > cdAt) return no('zip.shape', 'The kit file has a broken entry.', where);
		dataAt.set(e.name, start);
		expect = start + e.comp;
	}
	if (expect !== cdAt) return no('zip.shape', 'The kit file has bytes that belong to no entry.');

	/** @type {Map<string, Uint8Array>} */
	const files = new Map();
	for (const e of entries) {
		const raw = bytes.subarray(/** @type {number} */ (dataAt.get(e.name)), /** @type {number} */ (dataAt.get(e.name)) + e.comp);
		let data;
		try {
			// one byte of room past the declared size: fflate stops when the buffer is full, so a longer stream shows
			data = e.method === 0 ? raw.slice() : inflateSync(raw, { out: new Uint8Array(e.size + 1) });
		} catch {
			return no('zip.inflate', 'A file could not be unpacked.', e.name);
		}
		if (data.length > e.size) return no('zip.bomb', 'A file unpacks to more than it declares.', e.name);
		if (data.length !== e.size) return no('zip.sizes', 'A file unpacks to less than it declares.', e.name);
		// an exact copy, never a view into a shared buffer: the bytes are hashed by the callers
		if (data.byteOffset !== 0 || data.buffer.byteLength !== data.length) data = data.slice();
		if (crc32(data) !== e.crc) return no('zip.crc', 'A file is damaged (checksum).', e.name);
		files.set(e.name, data);
	}
	return { ok: true, files, problems: [] };
}

// ---------- asset limits (headers only: nothing here decodes a picture, a model or a sound) ----------

/** @param {Uint8Array} b @param {number[] | string} sig @param {number} [at] */
function starts(b, sig, at = 0) {
	if (b.length < at + sig.length) return false;
	for (let i = 0; i < sig.length; i++) if (b[at + i] !== (typeof sig === 'string' ? sig.charCodeAt(i) : sig[i])) return false;
	return true;
}

/** @param {Uint8Array} b @param {'png' | 'jpg' | 'webp' | 'ktx2'} ext @returns {{w: number, h: number} | null} the size the header states */
export function imageSize(b, ext) {
	const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
	if (ext === 'png') {
		if (!starts(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) || !starts(b, 'IHDR', 12) || b.length < 24) return null;
		return { w: dv.getUint32(16), h: dv.getUint32(20) };
	}
	if (ext === 'jpg') {
		if (!starts(b, [0xff, 0xd8, 0xff])) return null;
		let p = 2;
		while (p + 9 < b.length) {
			if (b[p] !== 0xff) return null;
			const m = b[p + 1];
			if (m === 0xff) {
				p++;
				continue;
			}
			if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01) {
				p += 2;
				continue;
			}
			if (m === 0xda || m === 0xd9) return null;
			if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { w: dv.getUint16(p + 7), h: dv.getUint16(p + 5) };
			p += 2 + dv.getUint16(p + 2);
		}
		return null;
	}
	if (ext === 'webp') {
		if (!starts(b, 'RIFF') || !starts(b, 'WEBP', 8) || b.length < 30) return null;
		if (starts(b, 'VP8X', 12)) return { w: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), h: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)) };
		if (starts(b, 'VP8L', 12)) {
			if (b[20] !== 0x2f) return null;
			const n = dv.getUint32(21, true);
			return { w: 1 + (n & 0x3fff), h: 1 + ((n >> 14) & 0x3fff) };
		}
		if (starts(b, 'VP8 ', 12)) {
			if (!starts(b, [0x9d, 0x01, 0x2a], 23)) return null;
			return { w: dv.getUint16(26, true) & 0x3fff, h: dv.getUint16(28, true) & 0x3fff };
		}
		return null;
	}
	if (ext === 'ktx2') {
		if (!starts(b, [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]) || b.length < 80) return null;
		return { w: dv.getUint32(20, true), h: Math.max(1, dv.getUint32(24, true)) };
	}
	return null;
}

/** The rest of a .ktx2 header: a flat picture or a cube, few levels, every level inside the file. @param {Uint8Array} b @returns {string} */
function ktx2Problem(b) {
	const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
	const u64 = (/** @type {number} */ o) => dv.getUint32(o + 4, true) * 4294967296 + dv.getUint32(o, true);
	const faces = dv.getUint32(36, true);
	const levels = Math.max(1, dv.getUint32(40, true));
	if (dv.getUint32(28, true) !== 0 || dv.getUint32(32, true) > 1 || (faces !== 1 && faces !== 6)) return 'a .ktx2 picture that is a volume or an array';
	if (levels > LIMITS.ktx2Levels || dv.getUint32(44, true) > 2 || b.length < 80 + levels * 24) return 'a .ktx2 picture with a layout kits do not accept';
	let unpacked = 0;
	for (let i = 0; i < levels; i++) {
		const at = u64(80 + i * 24);
		const len = u64(88 + i * 24);
		unpacked += u64(96 + i * 24);
		if (at < 80 + levels * 24 || at + len > b.length) return 'a .ktx2 picture whose levels are not inside the file';
	}
	const side = Math.min(LIMITS.imageSide, dv.getUint32(20, true)) * Math.min(LIMITS.imageSide, Math.max(1, dv.getUint32(24, true)));
	if (unpacked > Math.min(LIMITS.ktx2UnpackedBytes, side * faces * 32 + 4096)) return 'a .ktx2 picture that unpacks to more than a kit allows';
	return '';
}

/** One Opus packet's length in 48 kHz samples, from its first two bytes. @param {number} toc @param {number} second */
function opusSamples(toc, second) {
	const config = toc >> 3;
	const frame = config < 12 ? [480, 960, 1920, 2880][config & 3] : config < 16 ? [480, 960][config & 1] : [120, 240, 480, 960][config & 3];
	const count = (toc & 3) === 0 ? 1 : (toc & 3) === 3 ? second & 0x3f : 2;
	return Math.min(5760, frame * count);
}

let oggTable = /** @type {Uint32Array | null} */ (null);
/** The checksum of one Ogg page (its own four checksum bytes read as zero). @param {Uint8Array} b @param {number} from @param {number} to */
function oggCrc(b, from, to) {
	if (!oggTable) {
		oggTable = new Uint32Array(256);
		for (let n = 0; n < 256; n++) {
			let c = n << 24;
			for (let k = 0; k < 8; k++) c = c & 0x80000000 ? (c << 1) ^ 0x04c11db7 : c << 1;
			oggTable[n] = c >>> 0;
		}
	}
	let c = 0;
	for (let i = from; i < to; i++) c = ((c << 8) ^ oggTable[((c >>> 24) ^ (i >= from + 22 && i < from + 26 ? 0 : b[i])) & 0xff]) >>> 0;
	return c;
}

/**
 * Seconds of an Ogg Vorbis / Opus file, read from its pages without decoding: one stream, whole pages in
 * order from the first byte to the last, positions that never go back and a last page that states
 * one. The stated position is not trusted alone: packets are counted too (an Opus packet states its
 * own length; a Vorbis packet is counted as the most it can give), and the larger reading wins.
 * @param {Uint8Array} b @returns {number | null} null = not this type, or not a file this can measure
 */
function oggSeconds(b) {
	if (!starts(b, 'OggS') || b.length < 64) return null;
	const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
	const head = 27 + b[26];
	let rate = 0;
	let perPacket = 0;
	const opus = starts(b, 'OpusHead', head);
	if (opus) rate = 48000;
	else if (starts(b, '\u0001vorbis', head) && head + 30 <= b.length) {
		rate = dv.getUint32(head + 12, true);
		const exp = b[head + 28] >> 4;
		if (exp < 6 || exp > 13) return null;
		// a packet gives at most half of the long block
		perPacket = (1 << exp) / 2;
	}
	if (rate < 8000 || rate > 192000) return null;
	const serial = dv.getUint32(14, true);
	let last = -1;
	let lastSet = false;
	let samples = 0;
	let packets = 0;
	let open = false;
	let seq = dv.getUint32(18, true);
	for (let p = 0; p < b.length; seq = (seq + 1) >>> 0) {
		if (p + 27 > b.length || !starts(b, 'OggS', p) || b[p + 4] !== 0 || dv.getUint32(p + 14, true) !== serial) return null;
		// a page a decoder would drop (out of order, a wrong flag, a wrong checksum) is not counted around: the file is refused
		if (dv.getUint32(p + 18, true) !== seq || ((b[p + 5] & 1) === 1) !== open) return null;
		const segs = b[p + 26];
		let q = p + 27 + segs;
		if (q > b.length) return null;
		let end = q;
		for (let i = 0; i < segs; i++) end += b[p + 27 + i];
		if (end > b.length || oggCrc(b, p, end) !== dv.getUint32(p + 22, true)) return null;
		const lo = dv.getUint32(p + 6, true);
		const hi = dv.getUint32(p + 10, true);
		lastSet = !(lo === 0xffffffff && hi === 0xffffffff);
		if (lastSet) {
			const g = hi * 4294967296 + lo;
			if (g < last) return null;
			last = g;
		}
		for (let i = 0; i < segs; i++) {
			const n = b[p + 27 + i];
			// an empty packet is a lost one: a decoder fills it in
			if (!open && n === 0) samples += opus ? 5760 : perPacket;
			if (!open && n > 0) {
				packets++;
				if (opus) samples += packets > 2 ? opusSamples(b[q] ?? 0, n > 1 ? (b[q + 1] ?? 0) : 0) : 0;
				else if (((b[q] ?? 1) & 1) === 0) samples += perPacket;
			}
			open = n === 255;
			q += n;
		}
		if (q > b.length) return null;
		p = q;
	}
	if (!lastSet) return null;
	return Math.max(last, samples) / rate;
}

const MP3_RATES = [[11025, 12000, 8000], null, [22050, 24000, 16000], [44100, 48000, 32000]];
// kbps by [MPEG-1 ? 0 : 1][layer I, II, III]
const MP3_KBPS = [
	[[0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448], [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384], [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]],
	[[0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256], [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160], [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]]
];
/**
 * Seconds of an MPEG audio file, every frame counted, Layer I and II too (a browser plays those from
 * a .mp3 as well). A frame that does not state its bit rate ("free format") has no length to step
 * over, so it is counted and the reading moves on by its header only: never less than what plays.
 * @param {Uint8Array} b @returns {number | null}
 */
function mp3Seconds(b) {
	let p = 0;
	if (starts(b, 'ID3') && b.length > 10) p = 10 + ((b[6] & 0x7f) << 21) + ((b[7] & 0x7f) << 14) + ((b[8] & 0x7f) << 7) + (b[9] & 0x7f);
	// the sound starts here: a file that only holds a frame somewhere is another type with a .mp3 name
	if (p + 4 > b.length || b[p] !== 0xff || (b[p + 1] & 0xe0) !== 0xe0 || ((b[p + 1] >> 3) & 3) === 1 || ((b[p + 1] >> 1) & 3) === 0 || b[p + 2] >> 4 === 15 || ((b[p + 2] >> 2) & 3) === 3) return null;
	let seconds = 0;
	let frames = 0;
	while (p + 4 <= b.length) {
		if (b[p] !== 0xff || (b[p + 1] & 0xe0) !== 0xe0) {
			p++;
			continue;
		}
		const ver = (b[p + 1] >> 3) & 3;
		const layer = 4 - ((b[p + 1] >> 1) & 3); // 1, 2, 3; 4 = not a layer
		const br = b[p + 2] >> 4;
		const sr = (b[p + 2] >> 2) & 3;
		const rates = MP3_RATES[ver];
		if (!rates || layer === 4 || br === 15 || sr === 3) {
			p++;
			continue;
		}
		const rate = rates[sr];
		const kbps = MP3_KBPS[ver === 3 ? 0 : 1][layer - 1][br];
		const samples = layer === 1 ? 384 : layer === 2 || ver === 3 ? 1152 : 576;
		const pad = (b[p + 2] >> 1) & 1;
		const len = br === 0 ? 4 : layer === 1 ? (Math.floor((12000 * kbps) / rate) + pad) * 4 : Math.floor(((samples / 8) * kbps * 1000) / rate) + pad;
		seconds += samples / rate;
		frames++;
		p += Math.max(4, len);
	}
	return frames ? seconds : null;
}

/** @param {Uint8Array} b @returns {number | null} */
function wavSeconds(b) {
	if (!starts(b, 'RIFF') || !starts(b, 'WAVE', 8)) return null;
	const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
	for (let p = 12; p + 8 <= b.length; ) {
		const size = dv.getUint32(p + 4, true);
		if (starts(b, 'fmt ', p)) {
			if (p + 24 > b.length) return null;
			const tag = dv.getUint16(p + 8, true);
			const channels = dv.getUint16(p + 10, true);
			const rate = dv.getUint32(p + 12, true);
			const bits = dv.getUint16(p + 22, true);
			// the frame size is worked out here, never taken from the file's own word for it
			const frame = channels * Math.ceil(bits / 8);
			if (!(tag === 1 || tag === 3 || tag === 0xfffe) || channels < 1 || channels > 8 || rate < 8000 || rate > 192000 || bits < 8 || bits > 64) return null;
			if (dv.getUint16(p + 20, true) !== frame) return null;
			// one description only: a second one could be the one a decoder goes by
			for (let q = p + 8 + size + (size & 1); q + 8 <= b.length; q += 8 + dv.getUint32(q + 4, true) + (dv.getUint32(q + 4, true) & 1)) if (starts(b, 'fmt ', q)) return null;
			// the whole file as sound: no later chunk size can make it longer than this
			return b.length / (rate * frame);
		}
		p += 8 + size + (size & 1);
	}
	return null;
}

/**
 * A .glb's header and its parts, read without a model loader: exactly one JSON part first, at most one
 * data part right after it, and the file ends where the last part ends (a loader reads EVERY part and
 * lets a later one win, so a file with more is refused, not half read).
 * @param {Uint8Array} b
 * @returns {{ok: true, json: any, bin: Uint8Array | null} | {ok: false, text: string}}
 */
export function readGlb(b) {
	if (!starts(b, 'glTF') || b.length < 20) return { ok: false, text: 'not a .glb file' };
	const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
	if (dv.getUint32(4, true) !== 2 || dv.getUint32(8, true) !== b.length) return { ok: false, text: 'a .glb whose header does not match the file' };
	const jsonLen = dv.getUint32(12, true);
	if (dv.getUint32(16, true) !== 0x4e4f534a || 20 + jsonLen > b.length) return { ok: false, text: 'a .glb without a JSON part' };
	if (jsonLen > LIMITS.glbJsonBytes) return { ok: false, text: 'a .glb whose scene description is over 4 MB' };
	const text = utf8(b.subarray(20, 20 + jsonLen));
	let json = null;
	try {
		json = text === null ? null : JSON.parse(text);
	} catch {
		json = null;
	}
	if (!json || typeof json !== 'object' || Array.isArray(json)) return { ok: false, text: 'a .glb whose scene description cannot be read' };
	let bin = null;
	const at = 20 + jsonLen;
	if (at !== b.length) {
		if (at + 8 > b.length || dv.getUint32(at + 4, true) !== 0x004e4942 || at + 8 + dv.getUint32(at, true) !== b.length) return { ok: false, text: 'a .glb with parts kits do not accept' };
		bin = b.subarray(at + 8);
	}
	return { ok: true, json, bin };
}

const GLB_IMAGE_TYPES = /** @type {Record<string, 'png' | 'jpg' | 'webp' | 'ktx2'>} */ ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/ktx2': 'ktx2' });

/**
 * THE ASSET LIMITS, checked before any decoder sees the file: the type's magic bytes, picture side at
 * most 4096 px, the .glb caps (JSON part, nodes, meshes, materials, animations, no `uri` at all, inner
 * pictures under the picture rule) and sound at most 10 minutes.
 * @param {string} ext @param {Uint8Array} b @returns {string} '' when fine, else why not
 */
export function assetProblem(ext, b) {
	if (!ASSET_EXTS.includes(ext)) return 'a file type kits do not accept';
	if (!(b instanceof Uint8Array) || !b.length) return 'an empty file';
	if (ext === 'png' || ext === 'jpg' || ext === 'webp' || ext === 'ktx2') {
		const size = imageSize(b, ext);
		if (!size) return `not a .${ext} picture (its first bytes say otherwise)`;
		if (size.w < 1 || size.h < 1 || size.w > LIMITS.imageSide || size.h > LIMITS.imageSide) return `a picture larger than ${LIMITS.imageSide} px on a side`;
		return ext === 'ktx2' ? ktx2Problem(b) : '';
	}
	if (ext === 'glb') {
		const g = readGlb(b);
		if (!g.ok) return g.text;
		const n = (/** @type {string} */ k) => (Array.isArray(g.json[k]) ? g.json[k].length : g.json[k] === undefined ? 0 : Infinity);
		if (n('nodes') > LIMITS.glbNodes || n('meshes') > LIMITS.glbMeshes || n('materials') > LIMITS.glbMaterials || n('animations') > LIMITS.glbAnimations) return 'a model with more nodes, meshes, materials or animations than a kit allows';
		for (const k of ['buffers', 'images', 'bufferViews', 'accessors', 'textures']) if (n(k) === Infinity) return 'a .glb whose scene description cannot be read';
		if (n('accessors') > LIMITS.glbAccessors || n('bufferViews') > LIMITS.glbBufferViews || n('textures') > LIMITS.glbTextures || n('images') > LIMITS.glbTextures) return 'a model with more nodes, meshes, materials or animations than a kit allows';
		// no `uri` anywhere, extensions included: the model is whole in this one file
		let outside = false;
		let packed = false;
		const walked = walkJson(g.json, () => {}, (k) => {
			outside ||= k === 'uri';
			packed ||= k === 'EXT_meshopt_compression' || k === 'KHR_draco_mesh_compression';
		});
		if (outside) return 'a model that points at a file outside itself';
		// its real size is known only after a decoder ran
		if (packed) return 'a model with compressed geometry (Draco or Meshopt), which kits do not accept';
		if (walked) return 'a .glb whose scene description cannot be read';
		if (n('buffers') > 1) return 'a model that points at a file outside itself';
		const size = g.bin ? g.bin.length : 0;
		const whole = (/** @type {any} */ x) => Number.isInteger(x) && x >= 0;
		/** @type {any[]} */
		const views = g.json.bufferViews ?? [];
		for (const v of views) if (!isObj(v) || (v.buffer ?? 0) !== 0 || !whole(v.byteOffset ?? 0) || !whole(v.byteLength) || (v.byteOffset ?? 0) + v.byteLength > size) return 'a model whose data is not inside the file';
		// every accessor reads from the file's own data: one without a view makes a loader allocate its count
		const viewOf = (/** @type {any} */ i) => (whole(i) && i < views.length ? views[i] : null);
		for (const a of g.json.accessors ?? []) {
			const view = isObj(a) ? viewOf(a.bufferView) : null;
			if (!view || !whole(a.count) || a.count > view.byteLength) return 'a model whose data is not inside the file';
			if (a.sparse !== undefined && (!isObj(a.sparse) || !whole(a.sparse.count) || a.sparse.count > a.count || !viewOf(a.sparse.indices?.bufferView) || !viewOf(a.sparse.values?.bufferView))) return 'a model whose data is not inside the file';
		}
		for (const img of g.json.images ?? []) {
			const type = GLB_IMAGE_TYPES[plainText(img?.mimeType)];
			const view = viewOf(img?.bufferView);
			if (!type || !view || !g.bin) return 'a model with a picture kits do not accept';
			const why = assetProblem(type, g.bin.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength));
			if (why) return 'a model with ' + why;
		}
		return '';
	}
	const seconds = ext === 'ogg' ? oggSeconds(b) : ext === 'mp3' ? mp3Seconds(b) : wavSeconds(b);
	if (seconds === null) return `not a .${ext} sound kits can measure (its first bytes say otherwise)`;
	if (seconds > LIMITS.audioSeconds) return 'a sound longer than 10 minutes';
	return '';
}

// ---------- the validator ----------

const isObj = (/** @type {any} */ v) => !!v && typeof v === 'object' && !Array.isArray(v);
const own = (/** @type {any} */ o, /** @type {string} */ k) => Object.prototype.hasOwnProperty.call(o, k);

/** @param {Uint8Array | undefined} b @returns {any} the parsed JSON, or undefined when it is not strict UTF-8 JSON */
function readJson(b) {
	if (!b) return undefined;
	const text = utf8(b);
	if (text === null || text.charCodeAt(0) === 0xfeff) return undefined;
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
}

/**
 * Walk parsed JSON without recursion. `visit(key, value, path)` sees every string; `onKey(key, path)`
 * sees every object key; `path()` builds the place only when it is asked for. Numbers, booleans and
 * nulls cost nothing but a count. Returns '' when done, 'depth' when the value is nested deeper than
 * the format allows, 'size' when it holds more values than the format allows.
 * @param {any} root @param {(key: string, value: string, path: () => string) => void} visit @param {(key: string, path: () => string) => void} [onKey]
 * @returns {'' | 'depth' | 'size'}
 */
function walkJson(root, visit, onKey) {
	/** @typedef {{v: any, key: string, up: any, seg: string | number, depth: number}} Frame */
	/** @param {Frame | null} f @param {string | number} [last] */
	const pathOf = (f, last) => {
		const segs = last === undefined ? [] : [last];
		for (let n = f; n && n.up; n = n.up) segs.push(n.seg);
		let out = '';
		for (let i = segs.length - 1; i >= 0 && out.length < 200; i--) out += typeof segs[i] === 'number' ? `[${segs[i]}]` : (out ? '.' : '') + String(segs[i]).slice(0, 40);
		return out;
	};
	if (typeof root === 'string') visit('', root, () => '');
	if (!root || typeof root !== 'object') return '';
	/** @type {Frame[]} */
	const stack = [{ v: root, key: '', up: null, seg: '', depth: 0 }];
	let values = 0;
	while (stack.length) {
		const f = /** @type {Frame} */ (stack.pop());
		if (f.depth > LIMITS.jsonDepth) return 'depth';
		const list = Array.isArray(f.v);
		const keys = list ? null : Object.keys(f.v);
		const n = list ? f.v.length : /** @type {string[]} */ (keys).length;
		values += n;
		if (values > LIMITS.jsonValues) return 'size';
		for (let i = 0; i < n; i++) {
			const seg = keys ? keys[i] : i;
			const key = keys ? keys[i] : f.key;
			const v = f.v[seg];
			if (keys && onKey) onKey(key, () => pathOf(f, seg));
			if (typeof v === 'string') visit(key, v, () => pathOf(f, seg));
			else if (v && typeof v === 'object') stack.push({ v, key, up: f, seg, depth: f.depth + 1 });
		}
	}
	return '';
}

/** How many objects a list of three.js object JSON holds, children counted. @param {any} list */
function countObjects(list) {
	let n = 0;
	const stack = Array.isArray(list) ? list.map((o) => (isObj(o) && isObj(o.object) ? o.object : o)) : [];
	while (stack.length) {
		const o = stack.pop();
		if (!isObj(o)) continue;
		n++;
		if (Array.isArray(o.children)) for (const c of o.children) stack.push(c);
		if (n > 1_000_000) break;
	}
	return n;
}

/** @param {any} a @param {any} b plain JSON equality, key order ignored */
function sameJson(a, b) {
	const norm = (/** @type {any} */ v) => JSON.stringify(v, (_k, x) => (isObj(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x));
	return norm(a) === norm(b);
}

/**
 * THE SHAPE CHECK of a bundle's files, run at pack time, in the Worker at confirm and on every install
 * before a byte is written. `manifest.contents` in the answer is recomputed from the files.
 * It does not parse node code (the install path does, under the guest's rules) and it does not know
 * this build's official module ids: the caller checks `manifest.needs.modules` against its table.
 * @param {Map<string, Uint8Array>} files
 * @returns {Promise<{ok: boolean, manifest: any, problems: {rule: string, where: string, text: string}[]}>}
 */
export async function validateBundle(files) {
	/** @type {{rule: string, where: string, text: string}[]} */
	const problems = [];
	const bad = (/** @type {string} */ rule, /** @type {string} */ where, /** @type {string} */ text) => {
		if (problems.length < 100) problems.push({ rule, where: String(where).slice(0, 200), text });
	};
	const fail = () => ({ ok: false, manifest: null, problems });
	if (!(files instanceof Map)) {
		bad('files', '', 'This is not a kit.');
		return fail();
	}
	// the same caps as the reader, so a file map that did not come through it is held to them too
	let total = 0;
	/** @type {Record<string, string[]>} */
	const byType = { manifest: [], readme: [], part: [], session: [], node: [], panel: [], index: [], asset: [] };
	const folded = new Set();
	for (const [path, bytes] of files) {
		const kind = bundlePath(path);
		if (!kind || !(bytes instanceof Uint8Array)) {
			bad('name', String(path), 'A kit cannot hold a file with this name.');
			continue;
		}
		const fold = path.normalize('NFKC').toLowerCase();
		if (folded.has(fold)) bad('twin', path, 'The kit holds two files whose names differ only by upper and lower case.');
		folded.add(fold);
		if (bytes.length > kind.cap) bad('cap', path, 'This file is larger than a kit allows for its kind.');
		total += bytes.length;
		byType[kind.type].push(path);
	}
	if (files.size > LIMITS.entries) bad('entries', '', `A kit holds at most ${LIMITS.entries} files.`);
	if (total > LIMITS.unpackedBytes) bad('unpacked', '', 'The kit unpacks to more than 60 MB.');
	if (byType.node.length > LIMITS.nodes) bad('nodes', '', `A kit holds at most ${LIMITS.nodes} code nodes.`);
	if (byType.panel.length > LIMITS.panels) bad('panels', '', `A kit holds at most ${LIMITS.panels} scene panels.`);
	if (problems.length) return fail();

	const m = readJson(files.get('bundle.json'));
	if (!isObj(m)) {
		bad('manifest', 'bundle.json', 'The kit has no readable bundle.json.');
		return fail();
	}
	const W = 'bundle.json';
	for (const k of Object.keys(m)) if (!PACK_FIELDS.manifest.includes(k)) bad('manifest.key', W, `bundle.json has a field this format does not know: ${k.slice(0, 40)}.`);
	const text = (/** @type {string} */ k, /** @type {number} */ max, /** @type {number} */ min = 1) => {
		const v = m[k];
		if (typeof v !== 'string' || v.length < min || v.length > max || v !== v.trim()) bad('manifest.' + k, W, `bundle.json: ${k} must be text of ${min} to ${max} characters.`);
		else if (hasHiddenChars(v) || /[\n\r\t]/.test(v)) bad('text.hidden', W, `bundle.json: ${k} holds invisible or direction-changing characters.`);
		else if (urlProblem(k, v)) bad('url', W, `bundle.json: ${k} holds a link.`);
	};
	if (m.format !== BUNDLE_FORMAT) bad('manifest.format', W, 'This kit was made for a newer version of the app.');
	if (typeof m.item !== 'string' || !ITEM_ID.test(m.item)) bad('manifest.item', W, 'bundle.json: item must be the listing id.');
	if (typeof m.owner !== 'string' || !ITEM_ID.test(m.owner)) bad('manifest.owner', W, 'bundle.json: owner must be the publisher id.');
	if (!KINDS.includes(m.kind)) bad('manifest.kind', W, 'bundle.json: kind must be node, system or scene.');
	text('name', 80);
	if (typeof m.slug !== 'string' || !/^[a-z][a-z0-9-]{1,39}$/.test(m.slug)) bad('manifest.slug', W, 'bundle.json: slug must be 2 to 40 lower-case letters, digits or dashes, starting with a letter.');
	if (typeof m.version !== 'string' || !SEMVER_RE.test(m.version)) bad('manifest.version', W, 'bundle.json: version must look like 1.0.0.');
	text('summary', 200, 0);
	if (!Array.isArray(m.tags) || m.tags.length > 6 || m.tags.some((/** @type {any} */ t) => typeof t !== 'string' || !/^[a-z0-9][a-z0-9-]{0,23}$/.test(t)) || new Set(m.tags).size !== m.tags.length)
		bad('manifest.tags', W, 'bundle.json: at most 6 tags, each lower-case letters, digits or dashes.');
	if (!LICENSES.includes(m.license)) bad('manifest.license', W, 'bundle.json: the licence must be CC0-1.0, CC-BY-4.0 or MIT.');
	if (!Array.isArray(m.credits) || m.credits.length > 400 || m.credits.some((/** @type {any} */ c) => typeof c !== 'string' || !c || c.length > 300 || hasHiddenChars(c) || /[\n\r]/.test(c)))
		bad('manifest.credits', W, 'bundle.json: credits must be plain lines of at most 300 characters.');
	if (typeof m.appVersion !== 'string' || !/^[0-9A-Za-z.+-]{1,40}$/.test(m.appVersion)) bad('manifest.appVersion', W, 'bundle.json: appVersion must be the version that packed the kit.');
	if (!Array.isArray(m.modules) || m.modules.length) bad('manifest.modules', W, 'A kit cannot contain modules.');
	const needs = m.needs;
	if (!isObj(needs) || Object.keys(needs).some((k) => k !== 'modules' && k !== 'bundles') || !Array.isArray(needs.modules) || !Array.isArray(needs.bundles)) bad('manifest.needs', W, 'bundle.json: needs must list modules and bundles.');
	else {
		if (needs.bundles.length) bad('manifest.needs.bundles', W, 'A kit cannot need another kit yet.');
		const ids = new Set();
		if (needs.modules.length > 16) bad('manifest.needs.modules', W, 'A kit may need at most 16 official modules.');
		for (const row of needs.modules) {
			if (!isObj(row) || Object.keys(row).some((k) => k !== 'id' && k !== 'version') || typeof row.id !== 'string' || !/^[a-z][a-z0-9-]{0,39}$/.test(row.id) || typeof row.version !== 'string' || !SEMVER_RE.test(row.version) || ids.has(row.id)) {
				bad('manifest.needs.modules', W, 'bundle.json: a needed module is named by an official id and a version, once.');
				break;
			}
			ids.add(row.id);
		}
	}
	const c = m.contents;
	if (!isObj(c) || Object.keys(c).some((k) => !['nodes', 'panels', 'objects', 'assets'].includes(k)) || !Array.isArray(c.nodes) || !Array.isArray(c.panels) || !Array.isArray(c.assets) || !Number.isInteger(c.objects)) {
		bad('manifest.contents', W, 'bundle.json: contents must list nodes, panels, objects and assets.');
		return fail();
	}
	if (problems.length) return fail();

	// which files a kind holds
	const has = (/** @type {string} */ t) => byType[t].length > 0;
	if (m.kind === 'node' && (byType.node.length !== 1 || has('part') || has('session') || has('panel') || has('asset') || has('index'))) bad('kind.files', '', 'A node kit holds exactly one code node and nothing else.');
	if (m.kind === 'system' && (!has('part') || has('session'))) bad('kind.files', '', 'A system kit holds part.json and no session.json.');
	if (m.kind === 'scene' && (!has('session') || has('part'))) bad('kind.files', '', 'A scene kit holds session.json and no part.json.');

	// readme
	const readme = files.get('README.md');
	if (readme) {
		const t = utf8(readme);
		if (t === null) bad('readme', 'README.md', 'The readme is not plain text.');
		else if (t.length > LIMITS.readmeChars) bad('readme.size', 'README.md', 'The readme is longer than 20,000 characters.');
		else if (hasHiddenChars(t)) bad('text.hidden', 'README.md', 'The readme holds invisible or direction-changing characters.');
	}

	// nodes: every file is listed once, under this listing's fixed prefix, with the hash of its bytes
	const libRe = new RegExp(`^${COMMUNITY_LIB_PREFIX}[a-z0-9]+(?:-[a-z0-9]+)*-${m.item}/(${NODE_NAME})$`);
	/** @type {{lib: string, version: string, hash: string}[]} */
	const nodes = [];
	const listedNodes = new Map();
	for (const row of c.nodes) {
		const lm = isObj(row) && typeof row.lib === 'string' && row.lib.length <= 160 ? libRe.exec(row.lib) : null;
		if (!lm || Object.keys(row).some((k) => !['lib', 'version', 'hash'].includes(k)) || typeof row.version !== 'string' || !SEMVER_RE.test(row.version) || typeof row.hash !== 'string' || !HASH_STAMP.test(row.hash)) {
			bad('nodes.row', W, `A code node must be listed as ${COMMUNITY_LIB_PREFIX}<author>-${m.item}/<name> with a version and a hash.`);
			continue;
		}
		const path = `nodes/${lm[1]}@${row.version}.js`;
		if (listedNodes.has(path)) bad('nodes.row', path, 'A code node is listed twice.');
		listedNodes.set(path, row);
	}
	for (const path of byType.node.sort()) {
		const bytes = /** @type {Uint8Array} */ (files.get(path));
		const code = utf8(bytes);
		const row = listedNodes.get(path);
		if (code === null || code.charCodeAt(0) === 0xfeff || code.includes('\r') || !code.endsWith('\n')) bad('nodes.text', path, 'A code node must be plain text with line feeds, ending in one.');
		else if (!/\bnode\s*\(\s*\{/.test(code)) bad('nodes.text', path, 'A code node must be written as node({...}).');
		if (!row) bad('nodes.unlisted', path, 'A code node file that bundle.json does not list.');
		else if (row.hash !== (await hashStamp(bytes))) bad('nodes.hash', path, 'A code node does not match its hash.');
		else nodes.push({ lib: row.lib, version: row.version, hash: row.hash });
	}
	for (const path of listedNodes.keys()) if (!files.has(path)) bad('nodes.missing', path, 'bundle.json lists a code node the kit does not hold.');

	// strings of every scene-shaped file: no links, no never-packed key
	/** @param {any} json @param {string} where */
	const checkTree = (json, where) => {
		let urls = 0;
		let nevers = 0;
		const deep = walkJson(
			json,
			(key, value, path) => {
				const why = urlProblem(key, value);
				if (why && urls++ < 5) bad('url', `${where}: ${path()}`, 'This kit holds ' + why + '.');
				if (!CODE_KEYS.has(key) && value.length <= 2000 && /[\u202a-\u202e\u2066-\u2069]/.test(value) && urls++ < 5) bad('text.hidden', `${where}: ${path()}`, 'A name or text holds direction-changing characters.');
			},
			(key, path) => {
				if (NEVER_KEYS.has(key) && nevers++ < 5) bad('pack.never', `${where}: ${path()}`, `This kit holds a field that never travels: ${key}.`);
				if ((key === '__proto__' || key === 'constructor' || key === 'prototype') && nevers++ < 5) bad('pack.key', `${where}: ${path()}`, 'This kit holds a field name kits do not accept.');
				if (urlProblem('', key) && urls++ < 5) bad('url', `${where}: ${path()}`, 'This kit holds a field name that is ' + LINK + '.');
			}
		);
		if (deep === 'depth') bad('json.depth', where, 'This file is nested deeper than a kit allows.');
		if (deep === 'size') bad('json.size', where, 'This file holds more values than a kit allows.');
	};

	// panels
	/** @type {{id: string, hash: string}[]} */
	const panels = [];
	const listedPanels = new Map();
	for (const row of c.panels) {
		if (!isObj(row) || Object.keys(row).some((k) => k !== 'id' && k !== 'hash') || typeof row.id !== 'string' || typeof row.hash !== 'string' || !HASH_STAMP.test(row.hash) || listedPanels.has(row.id)) {
			bad('panels.row', W, 'A scene panel must be listed once, by id and hash.');
			continue;
		}
		listedPanels.set(row.id, row);
	}
	for (const path of byType.panel.sort()) {
		const id = /** @type {any} */ (bundlePath(path)).m[1];
		const p = readJson(files.get(path));
		const row = listedPanels.get(id);
		if (!isObj(p) || p.id !== id || !isObj(p.spec) || (own(p, 'script') && typeof p.script !== 'string')) {
			bad('panels.shape', path, 'A scene panel must be {id, spec, script} with the id of its file name.');
			continue;
		}
		for (const k of Object.keys(p)) if (!PACK_FIELDS.panel.includes(k)) bad('pack.field', path, `A scene panel holds a field that does not travel: ${k.slice(0, 40)}.`);
		checkTree(p, path);
		const hash = await hashStamp(p.script ?? '');
		if (!row) bad('panels.unlisted', path, 'A scene panel file that bundle.json does not list.');
		else if (row.hash !== hash) bad('panels.hash', path, 'A scene panel script does not match its hash.');
		else panels.push({ id, hash });
	}
	for (const id of listedPanels.keys()) if (!files.has(`panels/${id}.json`)) bad('panels.missing', `panels/${id}.json`, 'bundle.json lists a scene panel the kit does not hold.');

	// part.json / session.json
	let objects = 0;
	const scenePath = m.kind === 'system' ? 'part.json' : m.kind === 'scene' ? 'session.json' : '';
	if (scenePath && files.has(scenePath)) {
		const s = readJson(files.get(scenePath));
		if (!isObj(s) || !Array.isArray(s.objects)) bad('scene.shape', scenePath, `${scenePath} must hold a list of objects.`);
		else {
			for (const k of Object.keys(s)) {
				const ok = m.kind === 'system' ? PACK_FIELDS.part.includes(k) : own(PACK_FIELDS.scene, k) && /** @type {any} */ (PACK_FIELDS.scene)[k] === 'pack';
				if (!ok) bad('pack.field', scenePath, `${scenePath} holds a field that does not travel: ${k.slice(0, 40)}.`);
			}
			if (m.kind === 'scene') {
				const mods = Array.isArray(s.modules) ? s.modules : s.modules === undefined ? [] : null;
				const want = needs.modules.map((/** @type {any} */ r) => r.id).sort();
				const got = mods ? mods.map((/** @type {any} */ r) => (typeof r === 'string' ? r : isObj(r) ? plainText(r.id) : '')).sort() : null;
				if (!got || !sameJson(got, want)) bad('scene.modules', scenePath, "The scene's module list must be exactly the official modules the kit says it needs.");
			}
			checkTree(s, scenePath);
			objects = countObjects(s.objects);
		}
	}
	if (m.kind !== 'node' && objects < 1) bad('scene.empty', scenePath, 'The kit holds no objects.');

	// assets: named by the hash of their bytes, of an accepted type, inside the limits, listed, indexed
	/** @type {{hash: string, ext: string, bytes: number, license?: string, source?: string}[]} */
	const assets = [];
	const listedAssets = new Map();
	for (const row of c.assets) {
		const fine =
			isObj(row) && Object.keys(row).every((k) => ['hash', 'ext', 'bytes', 'license', 'source'].includes(k)) && typeof row.hash === 'string' && /^[0-9a-f]{64}$/.test(row.hash) &&
			ASSET_EXTS.includes(row.ext) && Number.isInteger(row.bytes) && (row.license === undefined || (typeof row.license === 'string' && /^[A-Za-z0-9 .+-]{1,40}$/.test(row.license))) &&
			(row.source === undefined || (typeof row.source === 'string' && row.source.length >= 1 && row.source.length <= 300 && !hasHiddenChars(row.source) && !/[\n\r]/.test(row.source)));
		if (!fine || listedAssets.has(row.hash)) {
			bad('assets.row', W, 'An asset must be listed once, by hash, type and size.');
			continue;
		}
		listedAssets.set(row.hash, row);
	}
	for (const path of byType.asset.sort()) {
		const [, hash, ext] = /** @type {any} */ (bundlePath(path)).m;
		const bytes = /** @type {Uint8Array} */ (files.get(path));
		const row = listedAssets.get(hash);
		if ((await sha256Hex(bytes)) !== hash) {
			bad('assets.hash', path, 'An asset does not match the hash in its name.');
			continue;
		}
		const why = assetProblem(ext, bytes);
		if (why) bad('assets.limit', path, 'This kit holds ' + why + '.');
		if (!row) bad('assets.unlisted', path, 'An asset file that bundle.json does not list.');
		else if (row.ext !== ext || row.bytes !== bytes.length) bad('assets.row', path, 'An asset is listed with another type or size.');
		else {
			const verdict = licenseVerdict(row.license, m.license);
			if (verdict === 'block') bad('license', path, `An asset under ${row.license} cannot be shared in a kit under ${m.license}.`);
			assets.push({ hash, ext, bytes: bytes.length, ...(row.license !== undefined ? { license: row.license } : {}), ...(row.source !== undefined ? { source: row.source } : {}) });
		}
	}
	for (const [hash, row] of listedAssets) if (!files.has(`assets/${hash}.${row.ext}`)) bad('assets.missing', `assets/${hash}.${row.ext}`, 'bundle.json lists an asset the kit does not hold.');
	for (const line of creditLines(assets, m.license)) if (!m.credits.includes(line)) bad('license.credit', W, 'A credit line is missing for an asset that needs one.');
	const index = readJson(files.get('assets/index.json'));
	if (has('asset') || has('index')) {
		if (!Array.isArray(index)) bad('assets.index', 'assets/index.json', 'A kit with assets needs a readable assets/index.json.');
		else {
			const indexed = new Set();
			for (const row of index) {
				const file = isObj(row) ? row.file : null;
				const fm = typeof file === 'string' ? bundlePath(file) : null;
				if (!fm || fm.type !== 'asset' || !files.has(file) || row.hash !== fm.m[1] || indexed.has(file) || Object.keys(row).some((k) => !PACK_FIELDS.index.includes(k)) ||
					typeof row.name !== 'string' || row.name.length > 200 || hasHiddenChars(row.name) || /[\n\r]/.test(row.name) || urlProblem('name', row.name) || (row.kind !== undefined && (typeof row.kind !== 'string' || !/^[a-z0-9-]{1,24}$/.test(row.kind)))) {
					bad('assets.index', 'assets/index.json', 'assets/index.json must list each asset file of the kit once: {hash, name, kind, file}.');
					break;
				}
				indexed.add(file);
			}
			if (indexed.size !== byType.asset.length && !problems.some((p) => p.rule === 'assets.index')) bad('assets.index', 'assets/index.json', 'assets/index.json must list each asset file of the kit once.');
		}
	}

	// what bundle.json says is inside must be what is inside
	const computed = { nodes, panels, objects, assets };
	if (!problems.length && c.objects !== objects) bad('contents.objects', W, 'bundle.json counts another number of objects than the kit holds.');
	if (problems.length) return fail();
	return { ok: true, manifest: { ...m, contents: computed }, problems };
}

/**
 * What the card and the listing show about a kit. Give it the manifest `validateBundle` returned.
 * @param {any} manifest
 * @returns {{nodes: number, panels: number, objects: number, assets: number, bytes: number, needs: {id: string, version: string}[]}}
 */
export function summarize(manifest) {
	const c = isObj(manifest?.contents) ? manifest.contents : {};
	const list = (/** @type {any} */ v) => (Array.isArray(v) ? v : []);
	return {
		nodes: list(c.nodes).length,
		panels: list(c.panels).length,
		objects: Number.isInteger(c.objects) && c.objects > 0 ? c.objects : 0,
		assets: list(c.assets).length,
		bytes: list(c.assets).reduce((/** @type {number} */ n, /** @type {any} */ a) => n + (Number.isInteger(a?.bytes) && a.bytes > 0 ? a.bytes : 0), 0),
		needs: list(manifest?.needs?.modules).filter((/** @type {any} */ r) => isObj(r) && typeof r.id === 'string').map((/** @type {any} */ r) => ({ id: r.id, version: plainText(r.version) }))
	};
}

// ---------- the scan ----------

// Every repeat in these patterns is bounded and no two open repeats sit side by side: the scan reads
// text an author controls, so no input may make a pattern slow. The longest hit is under 2,000
// characters (scanText's windows overlap by more). A hit is only ever shown by its first characters,
// so a pattern stops at 64 of a key's body: enough to know it, cheap to look for.
const NB = '(?<![A-Za-z0-9])';
const TOKEN = '[A-Za-z0-9._~+/=-]{12,64}';
/** @type {{rule: string, severity: 'block' | 'warn', re: RegExp, keep?: number}[]} */
export const SCAN_RULES = [
	{ rule: 'key.provider', severity: 'block', re: new RegExp(NB + '(?:sk-ant-[A-Za-z0-9_-]{20,64}|sk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{32,64}|[sr]k_live_[A-Za-z0-9]{16,64}|whsec_[A-Za-z0-9]{24,64}|AIza[0-9A-Za-z_-]{35}|hf_[A-Za-z0-9]{30,64}|xai-[A-Za-z0-9]{40,64}|r8_[A-Za-z0-9]{30,64}|gsk_[A-Za-z0-9]{40,64}|pplx-[A-Za-z0-9]{32,64}|SG\\.[A-Za-z0-9_-]{16,128}\\.[A-Za-z0-9_-]{16,128})', 'g') },
	{ rule: 'key.cloud', severity: 'block', re: new RegExp(NB + '(?:A[KS]IA[0-9A-Z]{16}(?![A-Za-z0-9])|ya29\\.[A-Za-z0-9_-]{30,64}|dop_v1_[a-f0-9]{40,64}|GOCSPX-[A-Za-z0-9_-]{20,64}|aws_secret_access_key["\']?\\s{0,8}[:=]\\s{0,8}["\'`]?[A-Za-z0-9/+=]{40}|AccountKey=[A-Za-z0-9+/=]{40,64})', 'gi') },
	{ rule: 'key.sourcehost', severity: 'block', re: new RegExp(NB + '(?:gh[pousr]_[A-Za-z0-9]{36,64}|github_pat_[A-Za-z0-9_]{40,64}|glpat-[A-Za-z0-9_-]{20,64}|npm_[A-Za-z0-9]{36})', 'g') },
	{ rule: 'key.chat', severity: 'block', re: new RegExp(NB + '(?:xox[abceprs]-[A-Za-z0-9-]{10,64}|xapp-[A-Za-z0-9-]{10,64}|[MNO][A-Za-z\\d_-]{23,25}\\.[\\w-]{6}\\.[\\w-]{27,64}|\\d{8,10}:AA[A-Za-z0-9_-]{33})|hooks\\.slack\\.com\\/services\\/[A-Za-z0-9/]{20,64}|discord(?:app)?\\.com\\/api\\/webhooks\\/\\d{1,25}\\/[\\w-]{20,64}', 'g') },
	{ rule: 'key.pem', severity: 'block', re: /-----BEGIN [A-Z ]{0,30}PRIVATE KEY(?: BLOCK)?-----/g },
	{ rule: 'key.jwt', severity: 'block', re: new RegExp(NB + 'eyJ[A-Za-z0-9_-]{8,64}\\.eyJ[A-Za-z0-9_-]{8,64}\\.[A-Za-z0-9_-]{8,64}', 'g') },
	{ rule: 'key.bearer', severity: 'block', re: new RegExp('Authorization["\']?\\s{0,8}[:=,]\\s{0,8}(?:["\'`]\\s{0,8})?Bearer\\s{1,8}' + TOKEN + '|X-Api-Key["\']?\\s{0,8}[:=,]\\s{0,8}["\'`]?' + TOKEN, 'gi') },
	{ rule: 'url.password', severity: 'block', re: /\b[a-z][a-z0-9+.-]{1,15}:\/\/[^\s/:@"'`]{0,80}:[^\s/@"'`]{1,80}@[^\s"'`]/gi },
	{ rule: 'app.invite', severity: 'block', re: /[?&#]invite=[A-Za-z0-9._~-]{6,64}/g },
	{ rule: 'app.session', severity: 'block', keep: 3, re: /theprototype\.app[^\s"'`]{0,200}[?&#]s=[A-Za-z0-9._~-]{4,64}|[?&#]s=[A-Za-z0-9._~-]{8,64}&/g },
	{ rule: 'app.rejoin', severity: 'block', re: /\brejoin(?:Ticket|_ticket|-ticket)?["']?\s{0,8}[:=]\s{0,8}["'`]?[A-Za-z0-9._~-]{16,64}/gi },
	{ rule: 'pii.password', severity: 'warn', re: /(?<![A-Za-z0-9])(?:password|passwd|pwd)["']?\s{0,3}[:=]\s{0,3}["'`][^"'`\s]{6,80}["'`]|[;?&](?:password|passwd|pwd)=[^\s&;"'`]{6,80}/gi },
	{ rule: 'pii.email', severity: 'warn', re: /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){0,4}\.[A-Za-z]{2,24}\b/g },
	{ rule: 'pii.phone', severity: 'warn', re: /(?<![\w.+-])\+?\d{1,3}[ -]?\(?\d{2,4}\)?[ -]\d{3,4}[ -]\d{3,4}(?![\w-])/g },
	{ rule: 'pii.homepath', severity: 'warn', re: /(?:\/(?:Users|home)\/|[A-Za-z]:\\(?:Users|Documents and Settings)\\)[^\s/\\"'`:]{1,40}/g },
	{ rule: 'pii.network', severity: 'warn', re: /(?<![\d.])(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01])|169\.254)\.\d{1,3}\.\d{1,3}(?![\d.])|\bfe80:[0-9a-f:]{2,40}/gi },
	{ rule: 'pii.address', severity: 'warn', re: /\b\d{1,5}[ ]{1,4}(?:[A-Z][a-z]{1,20}[ ]{1,4}){1,3}(?:Street|St|Avenue|Ave|Road|Rd|Lane|Ln|Drive|Dr|Boulevard|Blvd|Way|Court|Ct|Place|Pl)\b\.?/g }
];

/** @param {string} hit @param {'block' | 'warn'} severity @param {number} [keep] a secret is never repeated: only the start that names its kind */
function excerptOf(hit, severity, keep = 4) {
	const flat = hit.replace(/\s+/g, ' ');
	return severity === 'block' ? flat.slice(0, keep) + '...' : flat.slice(0, 80);
}

const SCAN_STEP = 65536;
const SCAN_LEAD = 16;
const SCAN_TAIL = 4096;

/**
 * Text is read in windows of 64 KB that overlap, so the cost of the scan grows with the length of the
 * text and with nothing else; a hit counts in the window it starts in. If a pattern still fails on
 * some input the answer is a `block` finding (`scan.failed`), never a pass.
 * @param {string} text @param {string} where @returns {{rule: string, severity: 'block' | 'warn', where: string, excerpt: string}[]}
 */
export function scanText(text, where) {
	/** @type {{rule: string, severity: 'block' | 'warn', where: string, excerpt: string}[]} */
	const out = [];
	if (typeof text !== 'string' || !text) return out;
	/** @type {Map<string, Set<string>>} */
	const seen = new Map();
	try {
		for (let start = 0; start < text.length; start += SCAN_STEP) {
			const from = Math.max(0, start - SCAN_LEAD);
			const win = from === 0 && text.length <= SCAN_STEP + SCAN_TAIL ? text : text.slice(from, start + SCAN_STEP + SCAN_TAIL);
			for (const r of SCAN_RULES) {
				let had = seen.get(r.rule);
				if (!had) seen.set(r.rule, (had = new Set()));
				r.re.lastIndex = start - from;
				for (let m = r.re.exec(win); m && had.size < 20 && m.index < start - from + SCAN_STEP; m = r.re.exec(win)) {
					if (m[0] === '') r.re.lastIndex++;
					const excerpt = excerptOf(m[0], r.severity, r.keep);
					if (had.has(excerpt)) continue;
					had.add(excerpt);
					out.push({ rule: r.rule, severity: r.severity, where, excerpt });
				}
			}
		}
	} catch {
		out.push({ rule: 'scan.failed', severity: 'block', where, excerpt: '' });
	}
	return out;
}

/**
 * SECRETS AND PERSONAL DATA, over everything a kit says in text: bundle.json, the readme, node code,
 * panel specs and scripts, every string of part.json / session.json (names, user data, inline code)
 * and the text a .glb carries (extras, copyright, generator, names). A `block` finding has no
 * "publish anyway"; a `warn` needs the person's own tick. Excerpts of block findings are cut short.
 * @param {Map<string, Uint8Array>} files
 * @returns {{rule: string, severity: 'block' | 'warn', where: string, excerpt: string}[]}
 */
export function scanBundle(files) {
	/** @type {{rule: string, severity: 'block' | 'warn', where: string, excerpt: string}[]} */
	const out = [];
	if (!(files instanceof Map)) return out;
	const seen = new Set();
	/** @param {string} text @param {string} where */
	const scan = (text, where) => {
		for (const f of scanText(text, where)) {
			const key = f.rule + '\n' + f.where + '\n' + f.excerpt;
			if (seen.has(key) || out.length >= 500) continue;
			seen.add(key);
			out.push(f);
		}
	};
	/** a file the scan could not read to its end is a block, never a pass @param {string} path */
	const failed = (path) => void out.push({ rule: 'scan.failed', severity: 'block', where: path, excerpt: '' });
	for (const path of [...files.keys()].sort()) {
		const kind = bundlePath(path);
		const bytes = files.get(path);
		if (!kind || !(bytes instanceof Uint8Array)) continue;
		if (kind.type === 'asset') {
			if (kind.m[2] !== 'glb') continue;
			const g = readGlb(bytes);
			// keys are scanned too: `extras` is free-form
			if (g.ok && walkJson(g.json, (_k, v) => scan(v, path), (k) => scan(k, path))) failed(path);
			continue;
		}
		const text = utf8(bytes);
		if (text === null) continue;
		// the raw text catches what sits in keys and across fields; JSON strings are scanned again
		// unescaped, so a key written with \u escapes or split by \n is still seen
		scan(text, path);
		if (kind.type !== 'node' && kind.type !== 'readme') {
			const json = readJson(bytes);
			if (json !== undefined && walkJson(json, (_k, v) => scan(v, path), (k) => scan(k, path))) failed(path);
		}
	}
	return out.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'block' ? -1 : 1));
}

// ---------- packing ----------

/** A deep copy of JSON without the never-packed keys, at any depth. @param {any} v @param {number} [depth] @returns {any} */
function dropNever(v, depth = 0) {
	if (depth > LIMITS.jsonDepth) throw new Error('This is nested deeper than a kit allows.');
	if (Array.isArray(v)) return v.map((x) => dropNever(x, depth + 1));
	if (!isObj(v)) return v;
	/** @type {Record<string, any>} */
	const out = {};
	for (const k of Object.keys(v)) if (!NEVER_KEYS.has(k) && k !== '__proto__') out[k] = dropNever(v[k], depth + 1);
	return out;
}

/**
 * PACK a kit's files from a draft. Nothing here reads the app: the caller hands over plain data.
 *   draft = { item, owner, kind, name, slug, version, summary?, tags?, license, appVersion, readme?,
 *             nodes?:  [{lib, version, code}]      code already stamped with its `by-` lib (communityLib)
 *             panels?: [{id, spec, script?}]       anything else on a panel (its values) is dropped
 *             part?:   {objects, graphs, ...}      kind system; keys outside PACK_FIELDS.part are dropped
 *             session?:{...}                       kind scene; keys PACK_FIELDS.scene does not pack are dropped
 *             assets?: [{bytes, ext, name?, kind?, license?, source?}]
 *             needs?:  {modules: [{id, version}]} }
 * Hidden characters are stripped from the listing texts and the readme, the never-packed keys are
 * dropped at every depth, hashes and counts are computed. The result is NOT yet checked: run
 * `validateBundle(files)` and `scanBundle(files)` on it before a publish.
 * @param {any} draft @returns {Promise<{files: Map<string, Uint8Array>, manifest: any, bytes: Uint8Array}>}
 */
export async function buildBundle(draft) {
	const d = isObj(draft) ? draft : {};
	/** @type {Map<string, Uint8Array>} */
	const files = new Map();
	const json = (/** @type {any} */ v) => enc.encode(JSON.stringify(v));
	const line = (/** @type {any} */ s, /** @type {number} */ max) => stripHiddenChars(s).replace(/\s+/g, ' ').trim().slice(0, max);

	const nodes = [];
	for (const n of Array.isArray(d.nodes) ? d.nodes : []) {
		const name = String(n?.lib ?? '').split('/')[1] ?? '';
		// the code's own bytes, canonical line ends: the hash the scene's node library pins
		const code = String(n?.code ?? '').replace(/^\ufeff/, '').replace(/\r\n?/g, '\n').replace(/\n*$/, '\n');
		const bytes = enc.encode(code);
		files.set(`nodes/${name}@${n?.version}.js`, bytes);
		nodes.push({ lib: String(n?.lib), version: String(n?.version), hash: await hashStamp(bytes) });
	}
	const panels = [];
	for (const p of Array.isArray(d.panels) ? d.panels : []) {
		const script = typeof p?.script === 'string' ? p.script : '';
		files.set(`panels/${p?.id}.json`, json({ id: p?.id, spec: dropNever(p?.spec ?? {}), script }));
		panels.push({ id: String(p?.id), hash: await hashStamp(script) });
	}
	let objects = 0;
	if (d.kind === 'system' && isObj(d.part)) {
		const part = dropNever(Object.fromEntries(PACK_FIELDS.part.filter((k) => own(d.part, k)).map((k) => [k, d.part[k]])));
		files.set('part.json', json(part));
		objects = countObjects(part.objects);
	}
	const needs = { modules: (Array.isArray(d.needs?.modules) ? d.needs.modules : []).map((/** @type {any} */ r) => ({ id: String(r?.id), version: String(r?.version) })), bundles: [] };
	if (d.kind === 'scene' && isObj(d.session)) {
		const keep = Object.keys(d.session).filter((k) => own(PACK_FIELDS.scene, k) && /** @type {any} */ (PACK_FIELDS.scene)[k] === 'pack');
		const session = dropNever(Object.fromEntries(keep.map((k) => [k, d.session[k]])));
		files.set('session.json', json(session));
		objects = countObjects(session.objects);
	}
	const assets = [];
	const index = [];
	for (const a of Array.isArray(d.assets) ? d.assets : []) {
		const bytes = a?.bytes instanceof Uint8Array ? a.bytes : new Uint8Array(0);
		const hash = await sha256Hex(bytes);
		const ext = String(a?.ext ?? '').toLowerCase().replace(/^\./, '').replace(/^jpeg$/, 'jpg');
		const file = `assets/${hash}.${ext}`;
		if (files.has(file)) continue;
		files.set(file, bytes);
		const source = a?.source ? line(a.source, 300) : '';
		assets.push({ hash, ext, bytes: bytes.length, ...(a?.license ? { license: String(a.license) } : {}), ...(source ? { source } : {}) });
		index.push({ hash, name: line(a?.name ?? hash.slice(0, 8) + '.' + ext, 200), ...(a?.kind ? { kind: String(a.kind) } : {}), file });
	}
	if (assets.length) files.set('assets/index.json', json(index));
	const readme = stripHiddenChars(d.readme ?? '').replace(/\r\n?/g, '\n').slice(0, LIMITS.readmeChars);
	if (readme.trim()) files.set('README.md', enc.encode(readme));

	const manifest = {
		format: BUNDLE_FORMAT,
		item: String(d.item ?? ''),
		owner: String(d.owner ?? ''),
		kind: d.kind,
		name: line(d.name, 80),
		slug: String(d.slug ?? ''),
		version: String(d.version ?? ''),
		summary: line(d.summary, 200),
		tags: (Array.isArray(d.tags) ? d.tags : []).map((/** @type {any} */ t) => line(t, 24).toLowerCase()).filter(Boolean).slice(0, 6),
		license: d.license,
		credits: creditLines(assets, d.license),
		appVersion: String(d.appVersion ?? ''),
		contents: { nodes, panels, objects, assets },
		needs,
		modules: []
	};
	files.set('bundle.json', json(manifest));
	// the scene file's writer: the same call, the same level
	return { files, manifest, bytes: zipSync(Object.fromEntries(files), { level: 6 }) };
}
