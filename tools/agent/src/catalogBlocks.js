// 2.0 D0, the one tool catalog: what OTHER text gets from catalog.json. Three things, all plain functions over the
// parsed catalog, so core, the docs site, agent-skills and the Worker repo run the same code from the npm package:
//   1. marked blocks: `<!-- catalog:<kind> <arg> -->` ... `<!-- /catalog -->` in a hand-written page is rewritten
//      from the catalog (kinds below); the prose around it stays by hand
//   2. the name scan: a backticked tool, family, action or field name in hand-written text must exist in the catalog
//   3. the lock: sha256 of catalog.json's bytes, committed by a repo as catalog.lock beside what it generated
// Nothing here is model-facing: the tools' own text is the catalog's. Core: `npm run catalog` (blocks, --check) and
// `npm run check:catalog-names`. Elsewhere: `npx -p @theprototype/agent theprototype-agent catalog blocks|scan|lock` (see README).
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** @typedef {{tools: any[], connector?: any, permission?: Record<string, any>, audience?: Record<string, string>, renamed?: Record<string, string>}} Catalog */

/** sha256 of the catalog file's bytes, hex @param {string|Buffer} bytes */
export const catalogHash = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** text for a table cell: one line, no bar, and no em dash (house rule for text people read) @param {unknown} s */
const cell = (s) =>
	String(s ?? '')
		.replace(/\s*\n\s*/g, ' ')
		.replace(/\s*—\s*/g, ': ')
		.replace(/\|/g, '\\|')
		.trim();
const tick = (/** @type {string} */ s) => '`' + s + '`';
const table = (/** @type {string[]} */ head, /** @type {string[][]} */ rows) =>
	['| ' + head.join(' | ') + ' |', '|' + head.map(() => '---').join('|') + '|', ...rows.map((r) => '| ' + r.join(' | ') + ' |')].join('\n');

/** the tools as a connected assistant lists them (families grouped), else the full list @param {Catalog} c @returns {any[]} */
const view = (c) => c.connector?.tools ?? c.tools;
/** family -> action -> the tool's own name @param {Catalog} c @returns {Record<string, Record<string, string>>} */
const families = (c) => c.connector?.families ?? {};
/** a family's ACTIONS: its batch key (create_shape's `shapes`, a list sent with no action) is not one (2.0 AGEN-18) @param {Catalog} c @param {string} f */
const actionsOf = (c, f) => Object.keys(families(c)[f] ?? {}).filter((k) => k !== /** @type {any} */ (c.connector)?.batch?.[f]);

/** the full tool behind `tool` or `family.action` @param {Catalog} c @param {string} ref */
function fullTool(c, ref) {
	const [a, b] = ref.split('.');
	const name = b === undefined ? a : families(c)[a]?.[b];
	const t = name && c.tools.find((x) => x.name === name);
	if (!t) throw new Error('the catalog has no tool ' + ref);
	return t;
}

/** a schema's type in a few words @param {any} s @returns {string} */
function typeOf(s) {
	if (!s || typeof s !== 'object') return '';
	if (Array.isArray(s.enum)) return s.enum.map((/** @type {unknown} */ v) => tick(JSON.stringify(v))).join(' / ');
	if (s.type === 'array') return 'list' + (s.items && typeOf(s.items) ? ' of ' + typeOf(s.items) : '');
	if (Array.isArray(s.type)) return s.type.join(' / ');
	if (Array.isArray(s.anyOf ?? s.oneOf)) return (s.anyOf ?? s.oneOf).map(typeOf).filter(Boolean).join(' / ');
	return s.type ?? '';
}

/** kind -> text between the markers @type {Record<string, (c: Catalog, arg: string) => string>} */
const KINDS = {
	// every tool a connected assistant lists: name, title, a family's actions
	tools: (c) =>
		table(
			['tool', 'what it is', 'actions'],
			view(c).map((t) => [tick(t.name), cell(t.title ?? ''), actionsOf(c, t.name).map(tick).join(', ')])
		),
	// the same names on one line
	names: (c) =>
		view(c)
			.map((t) => tick(t.name))
			.join(', '),
	families: (c) =>
		table(
			['family', 'actions'],
			Object.keys(families(c)).map((f) => [tick(f), actionsOf(c, f).map(tick).join(', ')])
		),
	// the fields of one tool or one family action: `fields edit_shape.pivot`
	fields: (c, ref) => {
		/** @type {string[][]} */ const rows = [];
		// a list of objects, or an object, shows its own fields one level down (`updates[].pivot`)
		const add = (/** @type {any} */ s, /** @type {string} */ pre, /** @type {number} */ depth) => {
			const req = new Set(s.required ?? []);
			for (const [k, v] of Object.entries(/** @type {Record<string, any>} */ (s.properties ?? {}))) {
				rows.push([tick(pre + k) + (req.has(k) ? ' (needed)' : ''), typeOf(v), cell(v.description ?? '')]);
				if (depth < 2 && v.type === 'array' && v.items?.properties) add(v.items, pre + k + '[].', depth + 1);
				else if (depth < 2 && v.properties) add(v, pre + k + '.', depth + 1);
			}
		};
		add(fullTool(c, ref).inputSchema ?? {}, '', 0);
		return rows.length ? table(['field', 'type', 'what it is'], rows) : 'No fields.';
	},
	// what a call needs from the person; a tool with no row is free
	permission: (c) =>
		table(
			['tool', 'needs'],
			Object.entries(c.permission ?? {}).map(([n, p]) => [
				tick(n),
				typeof p === 'string'
					? p
					: cell(
							p.default +
								'; ' +
								Object.entries(p.cases ?? {})
									.map(([k, v]) => k + ' = ' + v)
									.join('; ')
						)
			])
		),
	// old name -> new name, from the catalog's `was` fields
	renamed: (c) => {
		const rows = Object.entries(c.renamed ?? {}).map(([old, now]) => [tick(old), tick(now)]);
		return rows.length ? table(['1.x name', '2.0 name'], rows) : 'No tool name has changed.';
	}
};
export const BLOCK_KINDS = Object.freeze(Object.keys(KINDS));

const OPEN = /<!-- catalog:([a-z]+)(?: ([^\s>]+))? -->/g;
const CLOSE = '<!-- /catalog -->';

/**
 * Rewrite every marked block of one page from the catalog. A page with no block comes back unchanged; a marker
 * inside a code fence is left as written.
 * @param {string} text @param {Catalog} catalog
 * @returns {{text: string, blocks: number, errors: string[]}}
 */
export function rewriteBlocks(text, catalog) {
	/** @type {string[]} */ const errors = [];
	let out = '';
	let at = 0;
	let blocks = 0;
	OPEN.lastIndex = 0;
	// a marker inside a code fence is an example, not a block
	/** @type {[number, number][]} */ const fences = [];
	for (const f of text.matchAll(/^[ \t]*(```|~~~)[^\n]*\n[\s\S]*?^[ \t]*\1[ \t]*$/gm)) fences.push([f.index, f.index + f[0].length]);
	for (let m; (m = OPEN.exec(text)); ) {
		const here = m.index;
		if (fences.some(([a, b]) => here > a && here < b)) continue;
		const start = m.index + m[0].length;
		const end = text.indexOf(CLOSE, start);
		const next = text.slice(start).search(/<!-- catalog:/);
		if (end < 0 || (next >= 0 && start + next < end)) {
			errors.push(m[0] + ' has no ' + CLOSE);
			continue;
		}
		let body;
		try {
			if (!KINDS[m[1]]) throw new Error('unknown block kind ' + m[1] + ' (' + BLOCK_KINDS.join(', ') + ')');
			body = KINDS[m[1]](catalog, m[2] ?? '');
		} catch (e) {
			errors.push(m[0] + ': ' + /** @type {Error} */ (e).message);
			continue;
		}
		out += text.slice(at, start) + '\n' + body + '\n';
		at = end;
		OPEN.lastIndex = end;
		blocks++;
	}
	return { text: out + text.slice(at), blocks, errors };
}

/** the text of a page with its generated blocks blanked (the scan reads only what a hand wrote) @param {string} text */
const handText = (text) => text.replace(/(<!-- catalog:[^>]*-->)[\s\S]*?(<!-- \/catalog -->)/g, (all) => all.replace(/[^\n]/g, ' '));

/** every name the catalog knows @param {Catalog} c */
export function catalogNames(c) {
	const tools = new Set([...c.tools.map((t) => t.name), ...view(c).map((t) => t.name)]);
	const fam = families(c);
	const actions = new Set(Object.values(fam).flatMap((a) => Object.keys(a)));
	const fields = new Set();
	const walk = (/** @type {any} */ s) => {
		if (!s || typeof s !== 'object') return;
		if (Array.isArray(s)) return void s.forEach(walk);
		for (const k of Object.keys(s.properties ?? {})) fields.add(k);
		for (const v of s.enum ?? []) if (typeof v === 'string') fields.add(v);
		for (const v of Object.values(s)) walk(v);
	};
	for (const t of [...c.tools, ...view(c)]) walk(t.inputSchema);
	return { tools, families: fam, actions, fields };
}

const SNAKE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/;

/**
 * The name scan. Reads the backticked spans of hand-written text and reports:
 *   - a name the catalog renamed (`was`), with its new name
 *   - `family.action` or `family {action: "x"}` where the family has no such action
 *   - a snake_case word that is no tool, family, action, field or listed value, unless `allow` has it
 * `allow` = words that are right but not the catalog's (a file format's key, another program's tool).
 * @param {string} text @param {Catalog} catalog @param {Iterable<string>} [allow]
 * @returns {{line: number, name: string, why: string}[]}
 */
export function scanNames(text, catalog, allow = []) {
	const known = catalogNames(catalog);
	const ok = new Set(allow);
	const renamed = catalog.renamed ?? {};
	/** @type {{line: number, name: string, why: string}[]} */ const out = [];
	const lines = handText(text).split('\n');
	let fence = false;
	lines.forEach((ln, i) => {
		if (/^\s*(```|~~~)/.test(ln)) return void (fence = !fence);
		if (fence) return;
		for (const m of ln.matchAll(/`([^`\n]+)`/g)) {
			const span = m[1].trim();
			const bad = (/** @type {string} */ name, /** @type {string} */ why) => out.push({ line: i + 1, name, why });
			if (ok.has(span)) continue;
			const head = /^([a-z][a-z0-9_]*)(?:\.([a-z][a-z0-9_]*))?\b/.exec(span);
			if (!head) continue;
			const [, a, b] = head;
			const dotted = b === undefined ? a : a + '.' + b;
			if (Object.hasOwn(renamed, dotted)) bad(dotted, 'renamed: now ' + renamed[dotted]);
			else if (b === undefined && Object.hasOwn(renamed, a)) bad(a, 'renamed: now ' + renamed[a]);
			else if (Object.hasOwn(known.families, a)) {
				const act = b ?? /^\S+\s*\{\s*"?action"?\s*:\s*["']([a-z0-9_]+)["']/.exec(span)?.[1];
				if (act !== undefined && (!Object.hasOwn(known.families[a], act) || /** @type {any} */ (catalog.connector)?.batch?.[a] === act) && !ok.has(a + '.' + act)) bad(a + '.' + act, 'the family ' + a + ' has no action ' + act);
			} else if (b === undefined && span === a && SNAKE.test(a) && !known.tools.has(a) && !known.actions.has(a) && !known.fields.has(a)) bad(a, 'not a tool, action or field of the catalog');
		}
	});
	return out;
}

/** an allow file: one word per line, `#` starts a comment @param {string} file @returns {string[]} */
export function readAllow(file) {
	if (!fs.existsSync(file)) return [];
	return fs
		.readFileSync(file, 'utf8')
		.split('\n')
		.map((l) => l.replace(/#.*/, '').trim())
		.filter(Boolean);
}

/** every .md / .mdx / .txt under the given files and folders @param {string[]} roots @returns {string[]} */
export function pages(roots) {
	/** @type {string[]} */ const out = [];
	const walk = (/** @type {string} */ p) => {
		const st = fs.statSync(p);
		if (st.isDirectory()) {
			for (const n of fs.readdirSync(p).sort()) if (n !== 'node_modules' && !n.startsWith('.')) walk(path.join(p, n));
		} else if (/\.(md|mdx|txt)$/.test(p)) out.push(p);
	};
	for (const r of roots) walk(r);
	return out;
}

/**
 * `theprototype-agent catalog <blocks|scan|lock> [paths] [--check] [--allow <file>] [--catalog <catalog.json>] [--lock <file>]`
 *   blocks  rewrite the marked blocks of every .md / .mdx / .txt under the paths (--check: exit 1 when one is stale)
 *   scan    the name scan over the same pages (exit 1 with a list when a name is not the catalog's)
 *   lock    write catalog.lock (sha256 of the catalog) here, or with --check fail when it names another catalog
 * A dependent repo's CI runs `catalog lock --check`, `catalog blocks <docs> --check` and `catalog scan <docs>`.
 * @param {string[]} argv @returns {number} the exit code
 */
export function runCatalog(argv) {
	const flag = (/** @type {string} */ n) => {
		const i = argv.indexOf('--' + n);
		return i < 0 ? undefined : argv[i + 1];
	};
	const check = argv.includes('--check');
	const valued = ['--allow', '--catalog', '--lock'];
	const rest = argv.filter((a, i) => !a.startsWith('--') && !valued.includes(argv[i - 1]));
	const [cmd, ...roots] = rest;
	const file = flag('catalog') ?? new URL('../catalog.json', import.meta.url);
	const bytes = fs.readFileSync(file);
	/** @type {Catalog} */ const catalog = JSON.parse(bytes.toString('utf8'));
	if (cmd === 'lock') {
		const lock = flag('lock') ?? 'catalog.lock';
		const want = catalogHash(bytes) + '\n';
		if (!check) return fs.writeFileSync(lock, want), console.log('wrote ' + lock + ' ' + want.trim()), 0;
		const have = fs.existsSync(lock) ? fs.readFileSync(lock, 'utf8') : '';
		if (have === want) return console.log(lock + ' names this catalog'), 0;
		console.error(lock + ' names another catalog (' + (have.trim() || 'no file') + ', this one is ' + want.trim() + '): run the generators, then `catalog lock`.');
		return 1;
	}
	if (cmd === 'blocks') {
		let bad = 0;
		let n = 0;
		for (const p of pages(roots)) {
			const text = fs.readFileSync(p, 'utf8');
			const r = rewriteBlocks(text, catalog);
			n += r.blocks;
			if (r.errors.length) (bad++, console.error(p + ':\n  ' + r.errors.join('\n  ')));
			else if (r.text !== text) {
				if (check) (bad++, console.error(p + ' is STALE: a catalog block changed. Run `catalog blocks` and commit.'));
				else fs.writeFileSync(p, r.text);
			}
		}
		if (!bad) console.log(n + ' catalog blocks ' + (check ? 'match the catalog' : 'written'));
		return bad ? 1 : 0;
	}
	if (cmd === 'scan') {
		const allow = flag('allow') ? readAllow(/** @type {string} */ (flag('allow'))) : [];
		let bad = 0;
		const list = pages(roots);
		for (const p of list) for (const hit of scanNames(fs.readFileSync(p, 'utf8'), catalog, allow)) (bad++, console.error(p + ':' + hit.line + ' `' + hit.name + '` ' + hit.why));
		if (bad) console.error(bad + ' names in hand-written text are not the catalog\'s. Fix the text, or add a word that is right to the allow file.');
		else console.log('name scan: ' + list.length + ' pages name only what the catalog has');
		return bad ? 1 : 0;
	}
	console.error('catalog blocks|scan|lock [paths] [--check] [--allow <file>] [--catalog <catalog.json>] [--lock <file>]');
	return 2;
}
