#!/usr/bin/env node
// deps-defaults — A DEPENDENCY BUMP THAT CHANGES A DEFAULT IS A SILENT REGRESSION.
//
// 1.93.0 shipped @threlte/extras 9.23, whose <Grid> stopped writing depth by default (depthWrite
// false): contact shadows and AO vanished, nothing in the diff of OUR code said why. The monthly
// deps lane reads this before merging a bump.
//
// It records the EFFECTIVE DEFAULTS of what the app uses with defaults:
//   - every threlte component the app imports (src/) plus the WATCH list below: the default of
//     each prop, read from the `let { a = 1, b } = $props()` destructuring of the installed .svelte
//   - the constructor defaults of the three materials / cameras / light shadows (instantiated).
// into scripts/ci/deps-defaults.json. A default is the text of the expression, so `DoubleSide` and
// `[20, 20]` compare as written.
//
//   node scripts/ci/deps-defaults.cjs                 print the snapshot of the installed versions
//   node scripts/ci/deps-defaults.cjs --write         refresh the committed snapshot (after review)
//   node scripts/ci/deps-defaults.cjs --diff          plain lines for every default that differs from
//                                                     the committed snapshot; exit 1 when any
//   options: --root <dir>      read node_modules from <dir> (default: the repo)
//            --against <file>  compare with this snapshot instead of the committed one
//
// A changed default is not always wrong: look at what the app passes (or does not pass), fix the
// call site (pass the old value explicitly) and then `--write`. tests/unit/depsDefaults.test.js
// fails while the snapshot is stale, so a bump PR cannot go green without somebody looking.

const fs = require('fs')
const path = require('path')

const REPO = path.resolve(__dirname, '../..')
const SNAPSHOT = path.join(__dirname, 'deps-defaults.json')
const PACKAGES = ['@threlte/core', '@threlte/extras', '@threlte/xr', 'three']

/** components watched even when src/ does not import them yet (named in the deps brief) */
const WATCH = ['Grid', 'ContactShadows', 'Sky', 'OrbitControls', 'Environment', 'Text', 'Canvas', 'Stars', 'Gizmo', 'Outlines']

/** three classes: constructed with no arguments, the listed props recorded */
const MATERIAL_PROPS = ['side', 'depthWrite', 'depthTest', 'transparent', 'opacity', 'alphaTest', 'blending',
	'colorWrite', 'toneMapped', 'fog', 'flatShading', 'wireframe', 'premultipliedAlpha', 'dithering',
	'polygonOffset', 'vertexColors', 'forceSinglePass', 'alphaToCoverage']
const THREE_CLASSES = {
	MeshBasicMaterial: MATERIAL_PROPS, MeshStandardMaterial: [...MATERIAL_PROPS, 'roughness', 'metalness', 'envMapIntensity'],
	MeshPhysicalMaterial: [...MATERIAL_PROPS, 'roughness', 'metalness', 'ior', 'transmission', 'clearcoat'],
	MeshLambertMaterial: MATERIAL_PROPS, MeshPhongMaterial: [...MATERIAL_PROPS, 'shininess'], MeshToonMaterial: MATERIAL_PROPS,
	MeshDepthMaterial: MATERIAL_PROPS, MeshNormalMaterial: MATERIAL_PROPS, ShadowMaterial: MATERIAL_PROPS,
	LineBasicMaterial: [...MATERIAL_PROPS, 'linewidth'], LineDashedMaterial: [...MATERIAL_PROPS, 'dashSize', 'gapSize'],
	PointsMaterial: [...MATERIAL_PROPS, 'size', 'sizeAttenuation'], SpriteMaterial: [...MATERIAL_PROPS, 'sizeAttenuation'],
	ShaderMaterial: MATERIAL_PROPS, RawShaderMaterial: MATERIAL_PROPS,
	PerspectiveCamera: ['fov', 'near', 'far', 'zoom', 'aspect'], OrthographicCamera: ['near', 'far', 'zoom'],
	DirectionalLight: ['intensity', 'castShadow'], SpotLight: ['intensity', 'angle', 'penumbra', 'decay', 'distance'],
	PointLight: ['intensity', 'decay', 'distance'],
}
const SHADOW_PROPS = ['bias', 'normalBias', 'radius', 'blurSamples']

/** split on top-level commas (not inside () [] {} or quotes); drops comments */
function splitTop(/** @type {any} */ src) {
	/** @type {any[]} */ const out = []
	let depth = 0, quote = null, cur = ''
	for (let i = 0; i < src.length; i++) {
		const c = src[i]
		if (quote) { cur += c; if (c === '\\') cur += src[++i]; else if (c === quote) quote = null; continue }
		if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue }
		if (c === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i + 2); if (i < 0) break; i++; continue }
		if (c === '"' || c === "'" || c === '`') { quote = c; cur += c; continue }
		if ('([{'.includes(c)) depth++
		else if (')]}'.includes(c)) depth--
		if (c === ',' && depth === 0) { out.push(cur); cur = ''; continue }
		cur += c
	}
	if (cur.trim()) out.push(cur)
	return out
}

/** index of the `}` closing the `{` at `open` */
function matchBrace(/** @type {any} */ src, /** @type {any} */ open) {
	let depth = 0, quote = null
	for (let i = open; i < src.length; i++) {
		const c = src[i]
		if (quote) { if (c === '\\') i++; else if (c === quote) quote = null; continue }
		if (c === '"' || c === "'" || c === '`') { quote = c; continue }
		if (c === '{') depth++
		else if (c === '}' && --depth === 0) return i
	}
	return -1
}

/** prop -> default text, from a Svelte component's source (runes `$props()` or legacy `export let`) */
function parseDefaults(/** @type {any} */ source) {
	/** @type {Record<string, any>} */ const props = {}
	const at = source.indexOf('$props()')
	if (at >= 0) {
		const open = source.lastIndexOf('let {', at)
		if (open >= 0) {
			const brace = source.indexOf('{', open)
			const body = source.slice(brace + 1, matchBrace(source, brace))
			for (const item of splitTop(body)) {
				const t = item.trim()
				if (!t || t.startsWith('...')) continue
				const eq = t.indexOf('=')
				if (eq < 0) { props[t.replace(/:.*$/, '').trim()] = '(none)'; continue }
				props[t.slice(0, eq).trim()] = t.slice(eq + 1).replace(/\s+/g, ' ').trim()
			}
		}
	}
	for (const m of source.matchAll(/export let (\w+)(?:\s*:\s*[^=;\n]+)?\s*(?:=\s*([^;\n]+))?/g)) {
		props[m[1]] = m[2] ? m[2].replace(/\s+/g, ' ').trim() : '(none)'
	}
	return props
}

function walk(/** @type {any} */ dir, /** @type {any[]} */ out = []) {
	if (!fs.existsSync(dir)) return out
	for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
		const p = path.join(dir, e.name)
		if (e.isDirectory()) { if (e.name !== 'webgpu') walk(p, out) } else out.push(p)
	}
	return out
}

/** names the app imports from the threlte packages */
function usedComponents() {
	const names = new Set(WATCH)
	for (const f of walk(path.join(REPO, 'src'))) {
		if (!/\.(svelte|ts|js)$/.test(f)) continue
		const text = fs.readFileSync(f, 'utf8')
		for (const m of text.matchAll(/import\s*\{([^}]*)\}\s*from\s*'@threlte\/(?:core|extras|xr)'/g)) {
			for (const n of m[1].split(',')) {
				const name = n.trim().split(/\s+as\s+/)[0].trim()
				if (/^[A-Z]/.test(name)) names.add(name)
			}
		}
	}
	return [...names].sort()
}

async function snapshot(root = REPO) {
	const nm = path.join(root, 'node_modules')
	/** @type {Record<string, any>} */ const versions = {}
	/** @type {Record<string, any>} */ const files = {}
	for (const pkg of PACKAGES) {
		const pj = path.join(nm, pkg, 'package.json')
		if (!fs.existsSync(pj)) continue
		versions[pkg] = JSON.parse(fs.readFileSync(pj, 'utf8')).version
		for (const f of walk(path.join(nm, pkg, 'dist')))
			if (f.endsWith('.svelte')) (files[path.basename(f, '.svelte')] ||= []).push([pkg, f])
	}
	/** @type {Record<string, any>} */ const components = {}
	for (const name of usedComponents()) {
		const hit = (files[name] || [])[0]
		if (!hit) continue
		components[`${hit[0]} ${name}`] = parseDefaults(fs.readFileSync(hit[1], 'utf8'))
	}
	/** @type {Record<string, any>} */ const three = {}
	const threePath = path.join(nm, 'three/build/three.module.js')
	if (fs.existsSync(threePath)) {
		const THREE = await import(require('url').pathToFileURL(threePath).href)
		for (const [cls, props] of Object.entries(THREE_CLASSES)) {
			if (!THREE[cls]) continue
			const o = new THREE[cls]()
			/** @type {Record<string, any>} */ const rec = {}
			for (const p of props) if (p in o && typeof o[p] !== 'function') rec[p] = String(o[p])
			if (o.shadow) for (const p of SHADOW_PROPS) if (p in o.shadow) rec[`shadow.${p}`] = String(o.shadow[p])
			three[cls] = rec
		}
	}
	return { versions, defaults: { components, three } }
}

/** plain lines for every default that differs: `<where>.<prop>: <was> -> <now>` */
function diff(/** @type {any} */ before, /** @type {any} */ after) {
	/** @type {any[]} */ const lines = []
	const flat = (/** @type {any} */ d) => {
		const m = new Map()
		for (const [pkg, group] of Object.entries(d))
			for (const [who, props] of Object.entries(group))
				for (const [p, v] of Object.entries(props)) m.set(`${pkg === 'three' ? 'three ' : ''}${who}.${p}`, v)
		return m
	}
	const a = flat(before), b = flat(after)
	for (const [k, v] of b) {
		if (!a.has(k)) lines.push(`${k}: (not a prop before) -> ${v}`)
		else if (a.get(k) !== v) lines.push(`${k}: ${a.get(k)} -> ${v}`)
	}
	for (const k of a.keys()) if (!b.has(k)) lines.push(`${k}: ${a.get(k)} -> (prop removed)`)
	return lines.sort()
}

function versionLines(/** @type {any} */ before, /** @type {any} */ after) {
	/** @type {any[]} */ const out = []
	for (const p of new Set([...Object.keys(before), ...Object.keys(after)]))
		if (before[p] !== after[p]) out.push(`${p}: ${before[p] || '(none)'} -> ${after[p] || '(none)'}`)
	return out
}

module.exports = { parseDefaults, snapshot, diff, versionLines, SNAPSHOT }

if (require.main === module) {
	const argv = process.argv.slice(2)
	const opt = (/** @type {any} */ n) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : null)
	main(argv, opt).catch((e) => { console.error(e); process.exit(2) })
}

async function main(/** @type {any} */ argv, /** @type {any} */ opt) {
	const snap = await snapshot(opt('--root') ? path.resolve(opt('--root')) : REPO)
	if (argv.includes('--write')) {
		fs.writeFileSync(SNAPSHOT, JSON.stringify(snap, null, '\t') + '\n')
		console.log(`wrote ${path.relative(REPO, SNAPSHOT)}`)
	} else if (argv.includes('--diff')) {
		const base = JSON.parse(fs.readFileSync(opt('--against') || SNAPSHOT, 'utf8'))
		for (const l of versionLines(base.versions, snap.versions)) console.log(`version ${l}`)
		const lines = diff(base.defaults, snap.defaults)
		for (const l of lines) console.log(`default ${l}`)
		console.log(lines.length ? `${lines.length} default(s) changed` : 'no default changed')
		process.exit(lines.length ? 1 : 0)
	} else console.log(JSON.stringify(snap, null, '\t'))
}
