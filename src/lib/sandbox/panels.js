// 67 S1: SCENE PANEL SCRIPTS IN THE GUEST. A scene panel's script is scene content (it reaches people who
// never approved its author: a shared scene, a template), so it runs in the 69 sandbox guest like Script
// nodes, behaviours and HUD custom elements: no DOM, no storage, no network, no app realm.
//
// The script is a function BODY, called once per person event (a press, a change) on the page of the
// person who made it, never by itself and never in Play:
//   event  {control, kind: 'press' | 'change', value?}     values  the panel's values (a copy)
//   scene  find(ref) / selected()  -> small read views {uuid, name, type, position, rotation, scale}
//          create(spec) (the create_objects spec), copy(ref, {position?, rotation?, scale?, name?}),
//          move(ref, {position?, rotation?, scale?}), remove(ref)
//   panel  set(id, value), status(text), log(text)          rand()  seeded per run
// Edits are QUEUED here and handed back as data; the host checks them (agentPanelCore checkRunEdits) and
// applies them after the call as ONE undo step (scenePanelRun.js). The guest's deadline bounds the call.

import { newGuest, loadSandbox, nestedTooDeep, SandboxReset, TOO_DEEP } from './engine.js';

/** the reads of the run in progress (host side) @type {{find: (ref: string) => any, selected: () => any[]} | null} */
let reads = null;

const ops = {
	__proto__: null,
	/** @param {string} ref */
	find: (ref) => (reads ? reads.find(String(ref ?? '').slice(0, 120)) : null),
	selected: () => (reads ? reads.selected() : [])
};


/** resolves once panel scripts can run */
export function panelSandboxReady() {
	return loadSandbox().then(() => true);
}

/**
 * Run a panel script for one event. `null` while the engine is loading (wait on panelSandboxReady), else
 * the guest's raw answer `{edits, set, status, log}` (untrusted data: check it) or `{error}`.
 * @param {string} code @param {any} event @param {Record<string, any>} values @param {number} seed
 * @param {{find: (ref: string) => any, selected: () => any[]}} readers @param {number} cap
 */
export function runPanelScriptInGuest(code, event, values, seed, readers, cap) {
	// A FRESH context per run, thrown away after it: a script that patched a built-in (JSON, Object, Map) or left
	// state on globalThis must never reach a later press, another panel or a revoked one (security read 67-scene)
	if (nestedTooDeep(String(code ?? ''))) return { error: TOO_DEEP };
	const g = newGuest(ops, [PANEL_PRELUDE]);
	if (!g) return null;
	g.running = String(code ?? '');
	reads = readers;
	try {
		const out = g.callEntry('__panelRun', String(code ?? ''), event ?? null, values ?? {}, seed >>> 0, cap);
		return out && typeof out === 'object' ? out : { error: 'the script gave no answer' };
	} catch (error) {
		if (error instanceof SandboxReset) return null;
		return { error: String(/** @type {any} */ (error)?.message ?? error) };
	} finally {
		reads = null;
		try {
			g.dispose();
		} catch {
			/* a context the deadline already tore down */
		}
	}
}

const PANEL_PRELUDE = String.raw`
(function () {
	'use strict';
	const B = __bridge;
	const msg = (e) => String((e && e.message) || e);
	const pose = (p) => (p && typeof p === 'object' ? { position: p.position, rotation: p.rotation, scale: p.scale, name: p.name } : {});
	Object.defineProperty(globalThis, '__panelRun', {
		value: (json) => {
			const [code, event, values, seed, cap] = B.decode(json);
			let fn;
			try {
				fn = new Function('event', 'values', 'scene', 'panel', 'rand', code);
			} catch (error) {
				return B.encode({ error: 'the script does not compile: ' + msg(error) });
			}
			const edits = [];
			const set = {};
			const logs = [];
			let status = null;
			const push = (e) => {
				if (edits.length >= cap) throw new Error('a run makes at most ' + cap + ' edits');
				edits.push(e);
			};
			const scene = Object.freeze({
				find: (ref) => B.call('find', String(ref)),
				selected: () => B.call('selected'),
				create: (spec) => push({ op: 'create', spec }),
				copy: (ref, p) => push(Object.assign({ op: 'copy', ref: String(ref) }, pose(p))),
				move: (ref, p) => push(Object.assign({ op: 'move', ref: String(ref) }, pose(p))),
				remove: (ref) => push({ op: 'remove', ref: String(ref) })
			});
			const panel = Object.freeze({
				set: (id, v) => { set[String(id)] = v; },
				status: (t) => { status = String(t); },
				log: (t) => { logs.push(String(t)); }
			});
			let s = seed >>> 0;
			const rand = () => {
				s = (s + 0x6d2b79f5) >>> 0;
				let t = s;
				t = Math.imul(t ^ (t >>> 15), t | 1);
				t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
				return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
			};
			try {
				fn(Object.freeze(Object.assign({}, event)), Object.freeze(Object.assign({}, values)), scene, panel, rand);
			} catch (error) {
				return B.encode({ error: msg(error) });
			}
			return B.encode({ edits, set, status, log: logs.join('; ').slice(0, 200) });
		}
	});
})();
`;
