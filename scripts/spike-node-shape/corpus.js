// NODE-14 spike: every Script node we can find. Scenes: real nodes. Tests / templates / docs: object
// literals read with acorn out of the source (a `code` string beside `type: 'script'`, a `data` of such
// an object, or an argument of a call that also takes the string 'script').
import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'acorn';
import { literalOf, NOT } from './nodeShape.js';
import { findScenes, readSession, graphsOf } from './inventory.js';

export function scriptsInScenes(root) {
	const out = [];
	for (const f of findScenes(root)) {
		const seen = new Set();
		for (const g of graphsOf(readSession(f))) for (const n of g.nodes) {
			if (n.type !== 'script' || seen.has(n.id)) continue;
			seen.add(n.id);
			out.push({ where: path.relative(root, f) + '#' + n.id, data: n.data ?? {} });
		}
	}
	return out;
}

function walk(n, fn, anc = []) {
	if (!n || typeof n.type !== 'string') return;
	fn(n, anc);
	const next = [...anc, n];
	for (const k of Object.keys(n)) {
		const v = n[k];
		if (Array.isArray(v)) for (const c of v) walk(c, fn, next);
		else if (v && typeof v.type === 'string') walk(v, fn, next);
	}
}
const prop = (obj, name) => obj.properties.find((p) => p.type === 'Property' && !p.computed && (p.key.name ?? p.key.value) === name);

export function scriptsInSource(file, stats) {
	const src = fs.readFileSync(file, 'utf8');
	let ast;
	try { ast = parse(src, { ecmaVersion: 'latest', sourceType: 'module', allowHashBang: true, allowReturnOutsideFunction: true }); }
	catch { try { ast = parse(src, { ecmaVersion: 'latest', sourceType: 'script', allowHashBang: true, allowReturnOutsideFunction: true }); } catch { stats.unparsed++; return []; } }
	const out = [];
	// `code: CODE` where CODE is a const string in the same file
	const consts = new Map();
	walk(ast, (n) => { if (n.type === 'VariableDeclarator' && n.id.type === 'Identifier' && n.init) { const v = literalOf(n.init); if (v !== NOT) consts.set(n.id.name, consts.has(n.id.name) ? NOT : v); } });
	const lit = (x) => (x?.type === 'Identifier' && consts.has(x.name) ? consts.get(x.name) : literalOf(x));
	walk(ast, (n, anc) => {
		if (n.type !== 'ObjectExpression') return;
		const code = prop(n, 'code');
		if (!code) return;
		const parent = anc[anc.length - 1], grand = anc[anc.length - 2];
		const typeIs = (o) => o?.type === 'ObjectExpression' && literalOf(prop(o, 'type')?.value) === 'script';
		const viaData = parent?.type === 'Property' && (parent.key.name ?? parent.key.value) === 'data' && typeIs(grand);
		const viaCall = parent?.type === 'CallExpression' && parent.arguments.some((x) => literalOf(x) === 'script');
		if (!typeIs(n) && !viaData && !viaCall) return;
		const text = lit(code.value);
		if (typeof text !== 'string') { stats.nonStatic++; return; }
		const data = { code: text };
		for (const k of ['inputs', 'outputs', 'name', 'a', 'b', 'c']) {
			const p = prop(n, k);
			if (!p) continue;
			const v = lit(p.value);
			if (v === NOT) { stats.nonStatic++; return; }
			data[k] = v;
		}
		out.push({ where: file + ':' + src.slice(0, n.start).split('\n').length, data });
	});
	return out;
}

export function scriptsInTree(root, dirs, exts = ['.js', '.cjs', '.mjs']) {
	const stats = { files: 0, unparsed: 0, nonStatic: 0 };
	const out = [];
	const walkDir = (d) => {
		for (const e of fs.readdirSync(d, { withFileTypes: true })) {
			if (e.name === 'node_modules' || e.name.startsWith('.') || e.name === 'spike-node-shape') continue;
			const p = path.join(d, e.name);
			if (e.isDirectory()) walkDir(p);
			else if (exts.some((x) => e.name.endsWith(x))) { stats.files++; for (const s of scriptsInSource(p, stats)) out.push({ ...s, where: path.relative(root, s.where) }); }
		}
	};
	for (const d of dirs) if (fs.existsSync(path.join(root, d))) walkDir(path.join(root, d));
	return { out, stats };
}
