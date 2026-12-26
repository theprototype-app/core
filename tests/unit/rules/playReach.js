// @ts-nocheck: test fixtures read as plain data
// THE REACH LIST, read from the code: every action a person, the AI or another page can do that these rules could break.
// `seen` is written by the run itself (mark), so a row counts as driven only when a case really did it and was checked.
import { readFileSync, readdirSync, existsSync, writeFileSync, mkdirSync } from 'node:fs';

const L = (p) => import(/* @vite-ignore */ '../../../src/' + p);
const files = (dir, out = []) => {
	for (const e of readdirSync(dir, { withFileTypes: true })) e.isDirectory() ? files(dir + '/' + e.name, out) : /\.(js|svelte)$/.test(e.name) && out.push(dir + '/' + e.name);
	return out;
};

/** the fields of a tool that choose WHAT it does (their values are separate actions) */
const PICKS = ['do', 'op', 'action', 'mode', 'kind', 'what'];

/** rows that cannot change or keep the scene, by rule: each says why, and they are counted beside the list */
const NOT_HERE = [
	['ai', /^(show|inspect|panels|files|assets\.upload|assets\.reference|playtest|accept_offer|install_modules|generate_mesh|leave|connect|join_session)\b/, 'the screen, files, sessions or another service'],
	['ai', /^hud\.select|^timeline\.open|^set_look\.(quality|shader_preview)|^scene\(action (export|label|pin|templates|versions)/, 'the screen or this device only'],
	['key', /^(panels|camera|view|navigation|movement|pip|voice|help|editor)\.|^nodes\.(frame|add-search|enter|leave|copy|breakpoint)|^uv\.(tool|space|lock|grab|now)|^animation\.grab|^transform\.|^scene\.(snapping|cornerSnap)|^objects\.(select-all|leave|quick-add|export)|^mesh\.(mode|select|grow|shrink|now|path-toggle)|-(alt|backspace|x|space|home|far)$/, 'view, choice of tool, or the same action on a second key'],
	['menu', /^Transform > (Gizmo|Handle|Lock|Orientation|Show|Snap)|^(Focus|Ping|Properties)|^Save as|^Download|…$|> Edit (mesh|shader)$|Sculpt mesh$/, 'the screen, a file, or opens a window (its work is driven by its own rows)'],
	['command', /./, 'a key row again, a device setting, or opens a window'],
	['wire', /^(cloud|hosts|ratelimited|kick|joinresult|clock|photo|tpchat|gettpchats|tprefs|chat|getchat|group$|session|scenefiles|userdata|sceneaccess|loading|disconnected|flowcursor|asset|getasset|vol|relink|linkaway|fastchan|colocated|livecap|atscene|sceneadopt|campreview|filmpose|lookstate|perflive|busy|lock|unlock|getroomanchor|roomanchor|devicenote|handmodel|manifest|getproject|ytext|getytext|draw|name$|envpresets|matpreset|getmatpreset|underlay|getunderlays|seed$|locked$)/, 'talk between pages (area Q2)']
];

/** @param {any} W an open world @returns {Promise<{id: string, src: string, skip?: string}[]>} */
export async function reachList(W, stage) {
	const rows = [];
	const add = (src, name, skip) => rows.push({ id: src + ':' + name, src, ...(skip ? { skip } : {}) });

	for (const g of W.catalog.nodeCatalog) for (const n of g.items) add('node', n.type);

	for (const [type, row] of Object.entries((await L('lib/wire/registry.js')).WIRE)) add('wire', type, row.layer ? 'link layer (area Q2)' : row.agent ? 'agent requests (area Q5)' : row.stream || row.floor === 'anyone' ? 'presence and session talk (area Q2)' : undefined);

	const kinds = new Set(['transform']);
	for (const f of files('src')) for (const m of readFileSync(f, 'utf8').matchAll(/registerHistoryKind\(\s*'([^']+)'/g)) kinds.add(m[1]);
	for (const k of [...kinds].sort()) add('history', k);

	const { SCENE_FIELDS } = await L('lib/format/sceneFields.js');
	for (const f of SCENE_FIELDS) add('field', f.key, f.write === 'read' ? 'old files only, never written' : ['id', 'name', 'createdAt', 'format', 'formatMinor', 'appVersion', 'count', 'thumbnail'].includes(f.key) ? 'names the save, not the scene' : undefined);

	const cat = await L('lib/agent/catalog/index.js');
	const tools = [...cat.FAMILIES.flatMap((f) => Object.entries(f.actions).map(([a, t]) => [f.family + '.' + a, t])), ...cat.STANDALONE.flat().map((t) => [t.name, t])];
	for (const [name, t] of tools) {
		const props = t.parameters?.properties ?? {};
		const pick = PICKS.find((k) => props[k]?.enum);
		const skip = t.marks?.read ? 'only reads' : undefined;
		if (!pick) add('ai', name, skip);
		else for (const v of props[pick].enum) add('ai', name + '(' + pick + ' ' + v + ')', skip ?? (/^(status|list|get|read|show|preview)$/.test(v) ? 'only reads' : undefined));
	}

	const menu = await L('lib/objectMenu.js');
	const paths = new Set();
	for (const id of stage) for (const it of menu.flattenMenuItems(menu.buildObjectMenuItems(id))) paths.add([...(it.path ?? []), it.label].join(' > '));
	for (const p of [...paths].sort()) add('menu', p);
	for (const c of (await L('lib/commandPalette.js')).buildCommands()) add('command', (c.group ?? c.section ?? '') + ' > ' + (c.label ?? c.title ?? c.id));
	for (const s of (await L('lib/shortcuts.js')).shortcuts) add('key', s.id);
	const once = new Map(rows.map((r) => [r.id, r]));
	for (const r of once.values()) r.skip ??= NOT_HERE.find(([src, re]) => r.src === src && re.test(r.id.slice(src.length + 1)))?.[2];
	return [...once.values()].map((r) => (r.skip ? r : { id: r.id, src: r.src }));
}

const DIR = process.env.REACH_DIR;
/** this run did and checked it @param {string} src @param {string} name */
const seen = new Set();
export function mark(src, name) {
	seen.add(src + ':' + name);
}
/** keep what this file drove, for the count over all of them @param {string} part */
export function keepSeen(part) {
	if (!DIR) return;
	mkdirSync(DIR, { recursive: true });
	writeFileSync(DIR + '/seen-' + part + '.json', JSON.stringify([...seen].sort()));
}
/** all runs together @param {any[]} rows */
export function count(rows) {
	const all = new Set(seen);
	if (DIR && existsSync(DIR)) for (const f of readdirSync(DIR)) if (f.startsWith('seen-')) for (const id of JSON.parse(readFileSync(DIR + '/' + f, 'utf8'))) all.add(id);
	const live = rows.filter((r) => !r.skip);
	return { rows: live.map((r) => ({ ...r, driven: all.has(r.id) })), skipped: rows.filter((r) => r.skip), unknown: [...all].filter((id) => !rows.some((r) => r.id === id)) };
}
