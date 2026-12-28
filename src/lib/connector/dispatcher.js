// Roadmap 86 B3/B4/B5 — ONE RELAYED CALL, FROM FRAME TO ANSWER. Pure (the agent, the visibility and the
// screenshot encoder are handed in), so every rule below is unit-tested against fakes:
//
//   · ONLY KNOWN TOOLS: an exact name from `tpAgent.tools()` (no alias repair for a remote caller) or one
//     of the three bridge tools; the agent-page-only tools are never reachable (protocol.js
//     CONNECTOR_BLOCKED_TOOLS, QUESTIONS-86-b Q3).
//   · EVERY CALL IS SCHEMA-CHECKED against the tool's own `parameters` — the schema a local agent reads
//     (argsSchema.js) — before anything runs.
//   · A READ-SCOPED grant cannot edit (the Worker only sends reads under 'read'; the tab refuses anyway).
//   · EDITS RUN THROUGH tpAgent.exec, i.e. with this person's role: a viewer's connector is refused there,
//     exactly as the person would be. One call = one undo step (exec's own batch).
//   · NO SCREENSHOT WHILE HIDDEN: the tab answers `hidden`, nothing is rendered.
//   · CANCEL / DISCONNECT: a queued call that was cancelled never runs; a wait_for_edit ends at once; a
//     call already inside a tool finishes (a tool is not interruptible) and its late answer is dropped.
//   · 86-fix N2: `join_session` (when the tab hands in `joinSession`) is an EDIT-scope call the PERSON
//     answers on a Join / Cancel card (joinSession.js); a cancel takes the card down.
//   · 108 A1: show {action: "assistant"} (when the tab hands in `handOver`) hands a task to the person's own Assistant. Its run calls
//     tools only through `inner` below: the SAME blocked list, schema check and scope as a relayed call, then the same
//     exec. While a run goes the app's own edits are refused "busy", so the run's one undo step never holds half of one.

import { BRIDGE_TOOLS, CONNECTOR_BLOCKED_TOOLS, MAX_IN_FLIGHT, MAX_WAIT_MS, answerFrame } from './protocol.js';
import { validateArgs, wrongInputHelp, wrongInputText } from './argsSchema.js';
import { READ_ONLY_TOOLS } from '../agent/agentCore.js';
import { isPhotoShot, screenshotWrites } from '../agent/contract.js';
import { isSheet } from '../agent/sheetCore.js';
import { personToolReads, PERSON_READ_CALLS } from '../ai/personToolNames.js';
import { INNER_LEFT_OUT } from './handoverCore.js';

/** screenshot sizes a connector may ask for (the Worker refuses images over 2 MB of base64) */
export const SHOT_DEFAULT = 768;
export const SHOT_MAX = 1024;
/** a look or a strip is many pictures on one: larger, under the same weight (encodeShot steps down until it fits) */
export const SHEET_SHOT_DEFAULT = 1536;
export const SHEET_SHOT_MAX = 1568;

/** the bridge tools' own schemas — the 55 bridge's (tools/agent/src/mcpTools.js bridgeTools), kept in step by a unit test */
export const BRIDGE_SCHEMAS = /** @type {Record<string, any>} */ ({
	// 2.0 AGEN-13: users / pings = where each person is (was the tool where_are_users)
	status: {
		type: 'object',
		properties: {
			users: { type: 'boolean', description: 'true = also where each person is and looks, as users (position, facing, floor, spots in front, body, hands in VR, who they are)' },
			pings: { type: 'boolean', description: 'with users: also list the recent pings (85b S2): id, who, how long ago, position, surface normal, the object it is on' },
			// plan 90 A1: a task this app handed to an agent (show say {to}) and how it goes
			delegated: { type: 'string', description: 'a taskId from show say {to}: its state and the agent\'s latest line' }
		}
	},
	screenshot: {
		type: 'object',
		properties: {
			view: { type: 'string', enum: ['current', 'top', 'front', 'iso', 'focus', 'camera', 'uv'] },
			uuid: { type: 'string', description: 'object to frame, the camera to look through (view camera), or the object whose UVs view uv draws' },
			uuids: { type: 'array', items: { type: 'string' }, description: 'objects to frame together' },
			from: {
				description: 'the angle around the subject, instead of view: front, back, left, right, top, below, iso, or {yaw, pitch} in degrees (yaw 0 = front, 90 = right; pitch 90 = from above)',
				anyOf: [
					{ type: 'string', enum: ['front', 'back', 'left', 'right', 'top', 'below', 'iso'] },
					{ type: 'object', properties: { yaw: { type: 'number' }, pitch: { type: 'number' } }, required: ['yaw', 'pitch'] }
				]
			},
			camera: {
				type: 'object',
				description: 'a free camera, instead of view and from',
				properties: {
					position: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, description: '[x,y,z]' },
					target: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, description: '[x,y,z]' }
				},
				required: ['position', 'target']
			},
			aspect: { description: 'width to height: "4:3" (default), "1:1", "16:9" or a number. view current defaults to the person\'s window', anyOf: [{ type: 'string' }, { type: 'number' }] },
			zoom: { type: 'number', description: 'above 1 is closer, 0.1 to 10' },
			margin: { type: 'number', description: 'room around the subject: 1 touches the frame, default 1.15' },
			suggest: { type: ['integer', 'boolean'], description: 'rank n (1-8) viewpoints of uuid or the scene: data, no picture' },
			subject: {
				type: 'string',
				enum: ['content', 'scene'],
				description: 'what a scene-wide shot frames: content leaves a sea or ground plane far bigger than the rest out (the default for iso, top and front when one is there; camera.subject.leftOut names it), scene frames everything'
			},
			size: { type: 'number', description: 'longest side in pixels' },
			uv: {
				type: 'object',
				description: 'with view uv: slot (index, id or name; default 0) and show: texture (the slot\'s image, default) or grid (a labelled test grid)',
				properties: { slot: { type: ['integer', 'string'] }, show: { type: 'string', enum: ['texture', 'grid'] } }
			},
			hud: { type: 'boolean', description: 'true = draw the game HUD this screen shows on top (score, timer, menus), laid out as on screen' },
			bones: { type: 'boolean', description: 'Rig skeletons on top. True = draw the skeletons of the rigged models in the frame on top of them, in this picture only (left side cyan, right orange, the middle yellow); the answer\'s rig.bones counts them' },
			weights: { type: 'string', description: 'A bone: paint its skin weights. Give a bone name (rig list names them): every mesh skinned to that bone is painted by how much it follows it, blue 0 to red 1, in this picture only; the answer\'s rig.weights names the meshes and how many vertices follow it. Frame the model: view focus with its uuid' },
			reference: { description: 'its id, or {id, size, grid, overlay}' },
			references: { type: 'boolean' },
			confirmId: { type: 'string' },
			wait: { type: 'number' },
			avatars: { type: 'boolean', description: 'true = keep the people (avatars, an agent\'s camera marker) in the frame; default leaves them out, except view current' },
			// 110 (110-data-eyes): picture fallbacks, for when the numbers (changed, probe relate / measure, edit_mesh summary) leave a doubt
			// (no field text: the listing's 600 bytes; bridgeHelp.js says each)
			shading: { type: 'string' },
			projection: { type: 'string' },
			dims: { type: 'boolean' },
			selection: { type: 'boolean' },
			only: { type: ['boolean', 'array'] },
			compare: { type: 'string' },
			words: { type: 'boolean' },
			look: { type: ['boolean', 'object'] },
			strip: { type: ['boolean', 'object'] },
			mode: { type: 'string', enum: ['frame', 'photo'], description: 'photo = a path-traced photo of the person\'s view; frame (default) = the picture of the scene' },
			samples: { type: 'integer', minimum: 1, maximum: 2048, description: 'mode photo: path-tracing samples (more = cleaner, slower; default 256)' },
			seconds: { type: 'number', minimum: 2, maximum: 600, description: 'mode photo: time limit in seconds (default 60)' },
			denoise: { type: 'boolean', description: 'mode photo: smooth the remaining noise (default true)' },
			save: { type: 'boolean', description: 'mode photo: also save the PNG to the Library under Scene shots/<scene> (default false)' },
			video: { type: 'object', description: 'mode photo: film a sequence instead, {sequence, name? (of the file), format?, resolution?, fps?, captions?: burn | file | both | none}, into the Library (file = a .vtt beside it). A phone films 20 s at most' },
			postEffects: {
				type: 'boolean',
				description:
					'true = draw it through the scene\'s post effects (bloom, vignette, colour grade …) as this screen shows them. The answer says postEffects "applied", or "unavailable" with a reason ("quality tier" = this device turned them off to keep its frame rate, usual on a phone: `how` says where the person raises it, or ask the person for higher quality: set_look action "quality": set_quality for a local agent)'
			}
		}
	},
	wait_for_edit: {
		type: 'object',
		properties: {
			timeout_ms: { type: 'number', description: 'default 30000, at most 120000' },
			since: { type: 'number', description: 'a time (ms, an answer\'s `at`)' },
			path: { type: 'string', description: 'a Library file: wait for it to change (answers path, version, by)' }
		}
	}
});

/** 86-fix N2: tools only a connector tab answers — tools/agent/src/mcpTools.js connectorOnlyTools(), kept in step by a unit test */
export const CONNECTOR_SCHEMAS = /** @type {Record<string, any>} */ ({
	join_session: {
		type: 'object',
		properties: { link: { type: 'string', description: 'the session link, invite link or session id the person gave you' } },
		required: ['link']
	},
});

/** 107 T0: a refused call names the help call (the connector lists a short form of every tool). The name is in
 * double quotes so the Worker's family wording leaves it alone: the tab's help takes its own tool names.
 * @param {string} tool @param {boolean} ownTool a tool the dispatcher answers itself: its listing is its whole text */
export const helpHint = (tool, ownTool) => (ownTool ? '' : ' Every field of it: what_can_you_do {"tool": "' + tool + '"}.');

/** tools that change nothing: allowed under a read scope */
const READ_TOOLS = new Set([...READ_ONLY_TOOLS, ...BRIDGE_TOOLS]);
/** 107b-int-3: every call a read scope may make, from the catalog itself (READ_TOOLS with no arguments + one call per
 * personToolReads branch): what the read-scope id scan walks, so a tool added later is scanned too
 * @returns {[string, Record<string, any>][]} */
export function readScopeCalls() {
	return [...[...READ_TOOLS].map((t) => /** @type {[string, Record<string, any>]} */ ([t, {}])), ...PERSON_READ_CALLS.filter(([t, a]) => personToolReads(t, a))];
}

/** @param {any} t */
const nameOf = (t) => String(t?.function?.name ?? t?.name ?? '');

/** what a browser says when a code chunk cannot be fetched (Chromium, Firefox, Safari) */
const CODE_LOAD_FAILED = /dynamically imported module|error loading dynamically|importing a module script failed|unable to preload/i;
const CODE_WORDS = 'its code could not be loaded, usually because a new version went live while this tab stayed open. Ask the person to reload the tab.';
const PROBE_WAIT_MS = 3000;

/**
 * 107b-int-3 (claude:9): a reply to a look-only connection names only the person, EVERYWHERE. Every string (and object
 * key) in the reply has each of `ids` (any case, as a whole word, and its UI short forms) replaced by "another person": a status's recent log
 * lines, a tool's notes, a list's fields. An image's bytes are passed through. Pure, exported for the unit test.
 * @param {any} value @param {string[]} ids
 */
export function scrubLookOnly(value, ids) {
	const esc = (/** @type {string} */ v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	// every form an id takes in text: the whole id and the short forms the UI shows (its first 6 / 5 characters,
	// shortPeer / peerLabel / agentChat), any case; one replacement for all of them, so two lines cannot be linked
	const forms = ids.flatMap((x) => {
		const w = String(x ?? '').trim();
		return w.length >= 2 ? [w, ...(w.length > 6 ? [w.slice(0, 6)] : []), ...(w.length > 5 ? [w.slice(0, 5)] : [])] : [];
	});
	// longest first, so the whole id is replaced before a short form of it could match inside
	const words = [...new Set(forms)].sort((x, y) => y.length - x.length);
	if (!words.length) return value;
	const re = new RegExp('(^|[^\\p{L}\\p{N}_])(?:' + words.map(esc).join('|') + ')(?![\\p{L}\\p{N}_])', 'giu');
	const str = (/** @type {string} */ t) => (t.length > 20000 && /^(data:|[A-Za-z0-9+/=]+$)/.test(t.slice(0, 64)) ? t : t.replace(re, '$1another person'));
	/** @param {any} v @returns {any} */
	const walk = (v) => {
		if (typeof v === 'string') return str(v);
		if (Array.isArray(v)) return v.map(walk);
		if (v && typeof v === 'object') {
			/** @type {Record<string, any>} */
			const out = {};
			for (const [k, x] of Object.entries(v)) out[str(k)] = walk(x);
			return out;
		}
		return v;
	};
	return walk(value);
}

/**
 * 107-int (claude:9): an error said to the AI app carries no other person's peer id and no other person's NAME, and no
 * file path. 107 sends a tool's `errors` / `skipped` reasons / `note` along with the error, and a lock skip names its
 * holder as `Name (peer <id>)` (lockNote.js): to the AI app it is "another person". `others` = the other people in the
 * session ({peerId, name}; the connector passes the roster without this tab's own row): each id and each name (whole
 * words, two letters or more) becomes "another person". A filesystem path or a file:/blob: URL becomes "[path]".
 * Pure, exported for the unit test.
 * @param {string} text @param {{peerId?: string, name?: string}[]} [others]
 */
export function scrubErrorText(text, others = []) {
	const esc = (/** @type {string} */ v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	let t = String(text)
		.replace(/is locked by .+? — they are editing it/g, 'is locked by another person — they are editing it')
		.replace(/ ?\(peer [^\s)]+\)/g, '')
		.replace(/\bpeer (?=[A-Za-z_-]*\d)[A-Za-z0-9_-]{4,}\b/g, 'another person');
	for (const o of others ?? []) {
		for (const v of [o?.peerId, o?.name]) {
			const w = String(v ?? '').trim();
			if (w.length < 2) continue;
			t = t.replace(new RegExp('(^|[^\\p{L}\\p{N}_])' + esc(w) + '(?![\\p{L}\\p{N}_])', 'giu'), '$1another person');
		}
	}
	return t
		.replace(/\b(?:file:\/\/|blob:)[^\s'")]+/g, '[path]')
		.replace(/(?:[A-Za-z]:\\|\/(?:home|Users|root|tmp|var|mnt|private)\/)[^\s'")]+/g, '[path]');
}

/**
 * @param {{
 *   agent: {tools: () => any[], exec: (name: string, args: any, call?: {connection: string | null}) => Promise<any>, status: () => any,
 *     waitForEdit: (ms?: number, opts?: {since?: any, connection?: string | null}) => Promise<any>, screenshot: (opts: any, call?: {connection?: string | null, stop?: () => string | null}) => Promise<string|null>, lastShot?: () => any},
 *   send: (text: string) => void,
 *   visible: () => boolean,
 *   encodeShot: (dataUrl: string) => Promise<{image: {mimeType: string, data: string}, width: number, height: number} | null>,
 *   joinSession?: (args: any, ctx: {onCancel: (fn: () => void) => void, connection: string | null}) => Promise<any>,
 *   whereAreUsers?: (args?: any) => any,
 *   waitForFile?: (path: string, ms: number, onStop: (stop: () => void) => void) => Promise<any>,
 *   toolCode?: Record<string, () => Promise<any>>,
 *   you?: () => {peerId: string|null, name: string, role: 'host'|'guest'|'editor'|'viewer', inVR: boolean},
 *   lastJoinResult?: () => any,
 *   openQuestions?: (connection: string | null) => Promise<any[]>,
 *   delegated?: (taskId: string, connection: string | null) => Promise<any>,
 *   others?: () => {peerId: string, name: string}[],
 *   metPeerIds?: () => string[],
 *   onCallStart?: (call: {id: string, tool: string}) => void,
 *   onCallEnd?: (call: {id: string, tool: string, ok: boolean}) => void,
 *   handOver?: {run: (args: any, ctx: {inner: (tool: string, args: any) => Promise<any>, tools: () => any[], connection: string, scope: 'read'|'edit'}) => Promise<any>,
 *     status: () => any, busy: () => boolean}
 * }} deps
 */
export function createDispatcher(deps) {
	/** id -> {cancelled, wake} @type {Map<string, {tool: string, cancelled: boolean, wake: (() => void) | null}>} */
	/** @type {Map<string, {tool: string, cancelled: boolean, wake: (() => void) | null, scope?: string}>} */
	const inFlight = new Map();
	/** scene calls run one at a time HERE, so a cancelled one that has not started never starts */
	/** @type {Promise<any>} */
	let queue = Promise.resolve();

	/** the scene tools this tab answers right now, by name @returns {Map<string, any>} */
	function sceneTools() {
		const map = new Map();
		for (const t of deps.agent.tools() ?? []) {
			const n = nameOf(t);
			if (n && !CONNECTOR_BLOCKED_TOOLS.has(n) && !map.has(n)) map.set(n, t?.function?.parameters ?? t?.parameters ?? t?.inputSchema);
		}
		return map;
	}

	/** the connector-only tools this tab answers (each when the tab hands it in) @returns {string[]} */
	const ownTools = () => [
		...(typeof deps.joinSession === 'function' ? ['join_session'] : []),
	];

	/** every name a relayed call may use (hello's `tools`) */
	function toolNames() {
		return [...BRIDGE_TOOLS, ...ownTools(), ...[...sceneTools().keys()].filter((n) => !BRIDGE_SCHEMAS[n] && !CONNECTOR_SCHEMAS[n])];
	}

	/** mcp-fix: listed tools this tab could not run just now, for status.missingTools @type {Map<string, string>} */
	const broken = new Map();
	/** @param {string} tool @param {any} a the call's answer */
	function noteOutcome(tool, a) {
		if (!('error' in a)) return void broken.delete(tool);
		const message = String(a.error?.message ?? '');
		if (CODE_LOAD_FAILED.test(message)) broken.set(tool, CODE_WORDS);
	}
	/** lazily-loaded tool code, tried once when the first status asks, so it is reported before anyone calls the tool */
	/** @type {Promise<void> | null} */
	let probed = null;
	function probeToolCode() {
		probed ??= Promise.all(
			Object.entries(deps.toolCode ?? {}).map(([name, load]) => load().then(() => broken.delete(name), () => void broken.set(name, CODE_WORDS)))
		).then(() => {});
		return Promise.race([probed, new Promise((resolve) => setTimeout(resolve, PROBE_WAIT_MS))]);
	}

	/** 113 row 1: a successful object answer carries `coerced` (what was read from text) when anything was
	 * @param {any} a a frame answer ({result} or {error}) @param {string[] | undefined} coerced */
	function withCoerced(a, coerced) {
		const r = a?.result;
		if (!coerced?.length || !r || typeof r !== 'object' || Array.isArray(r)) return a;
		return { ...a, result: { ...r, coerced } };
	}

	/** @param {string} id @param {{result: any} | {error: {code: string, message: string}}} answer */
	function answer(id, answer) {
		const call = inFlight.get(id);
		if (!call) return; // cancelled meanwhile: a late answer is dropped
		inFlight.delete(id);
		if (call.cancelled) return;
		try {
			deps.onCallEnd?.({ id, tool: call.tool, ok: !('error' in answer) });
		} catch {}
		noteOutcome(call.tool, answer);
		// 107b-int-3 (claude:9): a non-edit call's reply, success OR error, leaves through the look-only scrub
		deps.send(answerFrame(id, call.scope === 'edit' ? answer : scrubLookOnly(answer, otherIds())));
	}

	/** every other person's id this tab knows of: the roster, the open links and the host now, and everyone it has
	 * had a link to (connectionState.metPeerIds, via deps.metPeerIds), minus the person's own */
	const otherIds = () => {
		const me = deps.you?.()?.peerId ?? null;
		const s = (() => {
			try {
				return deps.agent.status() ?? {};
			} catch {
				return {};
			}
		})();
		const ids = [
			...(deps.others?.() ?? []).map((o) => o.peerId),
			...(Array.isArray(s.peers) ? s.peers.map((/** @type {any} */ p) => (typeof p === 'string' ? p : p?.id ?? p?.peerId)) : []),
			s.host,
			...(deps.metPeerIds?.() ?? [])
		];
		return ids.filter((x) => typeof x === 'string' && x && x.toLowerCase() !== String(me ?? '').toLowerCase());
	};
	/** @param {string} code @param {string} message */
	// 107-int (claude:9): EVERY error frame goes through the scrub — no other person's id or name, no file path
	const fail = (code, message) => ({ error: { code, message: scrubErrorText(message, deps.others?.() ?? []) } });

	/** @param {any} r */
	const isError = (r) => !!(r && typeof r === 'object' && !Array.isArray(r) && r.error);

	/**
	 * 107: an error answer's own details, said in the message — the frame carries a message only, so a tool's `errors`
	 * (a shader's per-node problems), `skipped` (why each object was left), `note` (an edit that was taken back) and
	 * `created` (what was made before it stopped) were dropped on the way to the AI app.
	 * @param {any} r
	 */
	const errorText = (r) => {
		const parts = [String(r.error)];
		const list = (/** @type {any} */ v) => (Array.isArray(v) ? v : []);
		const errs = list(r.errors).map(String);
		if (errs.length) parts.push('— ' + errs.slice(0, 6).join('; '));
		const skipped = list(r.skipped).map((/** @type {any} */ x) => [x?.reason, ...list(x?.errors)].filter(Boolean).join(': ')).filter(Boolean);
		if (skipped.length) parts.push('— ' + [...new Set(skipped)].slice(0, 6).join('; '));
		if (typeof r.note === 'string') parts.push('(' + r.note + ')');
		if (r.created) parts.push(JSON.stringify(r.created).slice(0, 600));
		// an update where no row changed anything answers as an error: each row's own fields (a bone's character
		// and joint, denied) ride along; the first row's text is the message already, a later "same as item" is dropped
		const rows = list(r.updated).map((/** @type {any} */ row, /** @type {number} */ i) => {
			if (!row || typeof row !== 'object') return null;
			const { errors: _e, ...rest } = row;
			if (i === 0 || /^same as item \d+$/.test(String(rest.error ?? ''))) delete rest.error;
			return Object.keys(rest).length ? rest : null;
		});
		// whole rows only, up to 400 characters: a cut inside a row's text could split a name or id past the scrub
		/** @type {string[]} */
		const kept = [];
		let size = 0;
		for (const row of rows) {
			const one = JSON.stringify(row);
			if (size + one.length > 400) break;
			kept.push(one);
			size += one.length + 1;
		}
		if (rows.some(Boolean) && kept.length) parts.push('rows: [' + kept.join(',') + ']' + (kept.length < rows.length ? ' (' + (rows.length - kept.length) + ' more)' : ''));
		return parts.join(' ').slice(0, 1000);
	};

	/** what status() tells a remote caller — the person's own view of where this tab is
	 * @param {'read'|'edit'} [scope] the call's scope, so the AI app knows whether it may only look (G1, roadmap 107b)
	 * @param {any[]} [questions] the questions still open for its calls: a lost confirmId is found here (G1) */
	function status(scope, questions) {
		const s = deps.agent.status() ?? {};
		const { notices: _n, ...rest } = s;
		// 86-fix: Claude acts AS this person — say who that is, and list them among the users
		const you = deps.you?.() ?? null;
		const others = Array.isArray(rest.peers) ? rest.peers : [];
		// 107b-int-3 (claude:9 on 108-people): a look-only connection gets the same people list as status {users: true} —
		// the person it acts as, and only a COUNT of everyone else (no other person's id or name, the host's included)
		const look = scope === 'read';
		const counted = look && Array.isArray(rest.peers);
		// 107b-int-3 (claude:9): a status reply to any non-edit scope has no business carrying the tab log (the logs tool
		// still reads it, through the look-only scrub)
		if (scope !== 'edit') delete rest.logs;
		if (look) {
			delete rest.peers;
			if (rest.host != null && rest.host !== you?.peerId) delete rest.host;
		}
		const users = you ? [{ id: you.peerId, name: you.name, you: true }, ...(look ? [] : others)] : look ? [] : others;
		const lastJoinResult = deps.lastJoinResult?.() ?? null;
		const gaps = [...broken].map(([name, reason]) => ({ name, reason }));
		if (gaps.length) rest.missingTools = [...(rest.missingTools ?? []).filter((/** @type {any} */ m) => !broken.has(m?.name)), ...gaps];
		return {
			...rest,
			...(you ? { you, peers: users } : {}),
			...(counted ? { otherPeople: others.length } : {}),
			...(lastJoinResult ? { lastJoinResult } : {}),
			tab: { visible: deps.visible(), connector: true },
			...(scope ? { access: scope === 'edit' ? 'edit' : 'look-only' } : {}),
			// 108 A1: whether a hand-over can go now (never the key, never the provider's account)
			...(deps.handOver ? { assistant: deps.handOver.status() } : {}),
			...(questions ? { openQuestions: questions } : {})
		};
	}

	/** @param {string} id @param {any} args @param {string | null} connection the call's own app (110: a reference image's picture asks per app) */
	async function screenshot(id, args, connection) {
		// 2.0 (AGEN-15): mode photo / video = the old take_photo: the page's photo executor answers, a hidden tab too (a PC
		// in the session may render it); the picture is downscaled like a screenshot, its facts ride beside it
		if (isPhotoShot(args)) {
			const asked0 = Date.now();
			const { mode, samples, seconds, denoise, save, video, confirmId, wait } = args;
			const url0 = await deps.agent.screenshot({ mode, samples, seconds, denoise, save, ...(video !== undefined ? { video } : {}), ...(typeof confirmId === 'string' ? { confirmId } : {}), ...(wait !== undefined ? { wait } : {}) }, { connection });
			const last = deps.agent.lastShot?.();
			const fresh0 = last && last.at >= asked0 ? last : null;
			if (inFlight.get(id)?.cancelled) return fail('cancelled', 'cancelled');
			if (!url0) return fresh0?.answer ? { result: fresh0.answer } : fail('failed', fresh0?.error ?? 'No photo was made.');
			const shot = await deps.encodeShot(url0);
			return { result: shot ? { ...shot, ...(fresh0?.photo ?? {}) } : (fresh0?.photo ?? {}) };
		}
		// 110-tour: suggest answers ranked viewpoints as data (rays, no render): no picture, so a hidden tab can answer
		if (args.suggest !== undefined && args.suggest !== false) {
			const asked0 = Date.now();
			await deps.agent.screenshot({ suggest: args.suggest, uuid: args.uuid, subject: args.subject, view: args.view, from: args.from, camera: args.camera });
			const last = deps.agent.lastShot?.();
			if (inFlight.get(id)?.cancelled) return fail('cancelled', 'cancelled');
			if (last && last.at >= asked0 && last.suggest) return { result: last.suggest };
			return fail('failed', last && last.at >= asked0 && last.error ? last.error : 'No viewpoints: the 3D view is not ready.');
		}
		if (!deps.visible()) return fail('hidden', 'Your theprototype tab is in the background, so nothing is rendered. Ask the person to bring the tab to the front, then try again.');
		const sheet = isSheet(args);
		const size = Math.max(64, Math.min(sheet ? SHEET_SHOT_MAX : SHOT_MAX, Number(args.size) || (sheet ? SHEET_SHOT_DEFAULT : SHOT_DEFAULT)));
		const asked = Date.now();
		const { view, uuid, uuids, from, camera, aspect, zoom, margin, subject } = args;
		const postEffects = args.postEffects === true ? true : undefined;
		// mcp-diorama2 (26): the HUD on top, and whether the people stay in the frame
		const extra = { ...(args.hud === true ? { hud: true } : {}), ...(typeof args.avatars === 'boolean' ? { avatars: args.avatars } : {}), ...(args.uv && typeof args.uv === 'object' ? { uv: args.uv } : {}), ...(args.bones === true ? { bones: true } : {}), ...(typeof args.weights === 'string' && args.weights.trim() ? { weights: args.weights.trim().slice(0, 120) } : {}), ...(args.shading !== undefined ? { shading: args.shading } : {}), ...(args.projection !== undefined ? { projection: args.projection } : {}), ...(args.dims === true ? { dims: true } : {}), ...(args.selection === true ? { selection: true } : {}), ...(args.only !== undefined ? { only: args.only } : {}), ...(args.compare !== undefined ? { compare: args.compare } : {}), ...(args.words !== undefined ? { words: args.words } : {}), ...(args.look !== undefined ? { look: args.look } : {}), ...(args.strip !== undefined ? { strip: args.strip && typeof args.strip === 'object' ? { ...args.strip, list: false } : args.strip } : {}) };
		// 110 row 1: a reference image's picture (alone, or in the frame) and the answer plumbing of its question
		const ref = {
			...(typeof args.reference === 'string' || (args.reference && typeof args.reference === 'object') ? { reference: args.reference } : {}),
			...(args.references === true ? { references: true } : {}),
			...(typeof args.confirmId === 'string' ? { confirmId: args.confirmId } : {}),
			...(args.wait !== undefined ? { wait: args.wait } : {})
		};
		// a sheet takes seconds: no picture of it is drawn once the tab is hidden or the call is gone
		const stop = () => (!deps.visible() ? 'the tab went to the background while the pictures were taken' : inFlight.get(id)?.cancelled !== false ? 'cancelled' : null);
		const url = await deps.agent.screenshot({ view, uuid, uuids, from, camera, aspect, zoom, margin, subject, size, ...(postEffects ? { postEffects } : {}), ...extra, ...ref }, { connection, ...(sheet ? { stop } : {}) });
		const used = deps.agent.lastShot?.();
		const fresh = used && used.at >= asked ? used : null;
		if (inFlight.get(id)?.cancelled) return fail('cancelled', 'cancelled');
		// 110 row 1: no picture because the person is being asked (or said no): the answer itself, with its confirmId
		if (!url && fresh?.answer) return { result: fresh.answer };
		if (!url) return fail('failed', fresh?.error ?? 'No frame: the person is in VR, or the 3D view is not ready.');
		// hidden while it rendered: nothing leaves the tab
		if (!deps.visible()) return fail('hidden', 'Your theprototype tab went to the background.');
		const camOf = (/** @type {any} */ f) => ({ position: f.position, target: f.target, fov: f.fov, zoom: f.zoom, view: f.view, subject: f.subject, ...(f.projection ? { projection: f.projection, orthoHeight: f.orthoHeight } : {}), ...(f.shading ? { shading: f.shading } : {}), ...(f.only ? { only: f.only } : {}), ...(f.drawnIn ? { drawnIn: f.drawnIn } : {}), ...(f.warning ? { warning: f.warning } : {}), ...(f.lights ? { lights: f.lights } : {}) });
		// 110 (110-data-eyes-2): words = the frame as rows, no picture leaves the tab
		if (fresh?.words) return { result: { words: fresh.words, camera: camOf(fresh), ...(fresh.frame ? { frame: fresh.frame } : {}), ...(fresh.compare ? { compare: fresh.compare } : {}), ...(fresh.dims ? { dims: fresh.dims } : {}), ...(fresh.selection ? { selection: fresh.selection } : {}) } };
		const shot = await deps.encodeShot(url);
		if (!shot) return fail('failed', 'The screenshot could not be encoded.');
		// one picture whatever was asked: a call through the connector carries one image
		if (fresh?.look) return { result: { ...shot, look: fresh.look } };
		if (fresh?.strip) return { result: { ...shot, strip: { ...fresh.strip, ...(args.strip?.list === true ? { list: 'not here: a connector call carries one image' } : {}) } } };
		// mcp-diorama2: what the post stack did for this frame, when it was asked for
		const post = postEffects && fresh?.postEffects ? { postEffects: fresh.postEffects, ...(fresh.reason ? { reason: fresh.reason } : {}), ...(fresh.detail ? { detail: fresh.detail } : {}), ...(fresh.how ? { how: fresh.how } : {}) } : {};
		// 108 V1: the UV view answers what is in it (no camera: nothing was looked at in 3D)
		if (fresh?.uv) return { result: { ...shot, uv: fresh.uv } };
		// 110 row 1: the reference image alone. The picture may have been sent SMALLER than it was drawn (the image cap): the
		// pixels an outline is given in are the pixels that were SENT, so the answer names that size
		if (fresh?.reference) {
			const side = Math.max(shot.width, shot.height);
			return { result: { ...shot, reference: { ...fresh.reference, picture: [shot.width, shot.height], on: { reference: fresh.reference.id, size: side } } } };
		}
		return { result: fresh ? { ...shot, ...post, camera: camOf(fresh), ...(fresh.compare ? { compare: fresh.compare } : {}), ...(fresh.dims ? { dims: fresh.dims } : {}), ...(fresh.selection ? { selection: fresh.selection } : {}), ...(fresh.frame ? { frame: fresh.frame } : {}), ...(fresh.hud ? { hud: fresh.hud } : {}), ...(fresh.rig ? { rig: fresh.rig } : {}), ...(fresh.references ? { references: fresh.references } : {}) } : shot };
	}

	/** @param {string} id @param {any} args @param {string | null} connection the call's own app (its grant id) */
	function waitForEdit(id, args, connection) {
		const ms = Math.max(0, Math.min(MAX_WAIT_MS, Number(args.timeout_ms) || 30000));
		// 113 row 4: a Library file instead of the scene (the files tool's own chunk watches it)
		if (typeof args.path === 'string' && args.path.trim())
			return new Promise((resolve) => {
				/** @type {() => void} */
				let stop = () => {};
				const call = inFlight.get(id);
				if (call)
					call.wake = () => {
						stop();
						resolve(fail('cancelled', 'cancelled'));
					};
				const watch = deps.waitForFile ?? ((/** @type {string} */ p, /** @type {number} */ m, /** @type {any} */ s) => import('../ai/filesTool.js').then((f) => f.waitForFileEdit(p, m, s)));
				watch(args.path, ms, (/** @type {() => void} */ fn) => (stop = fn)).then(
					(/** @type {any} */ r) => resolve(isError(r) ? fail('failed', String(r.error)) : { result: r }),
					(/** @type {any} */ e) => resolve(fail('failed', e instanceof Error ? e.message : String(e)))
				);
			});
		return new Promise((resolve) => {
			const call = inFlight.get(id);
			if (call) call.wake = () => resolve(fail('cancelled', 'cancelled'));
			deps.agent.waitForEdit(ms, { since: args.since, connection }).then((r) => resolve({ result: r }), () => resolve({ result: { changed: false, timedOut: true } }));
		});
	}

	/** one tool through tpAgent's exec, as a frame answer; `connection` = the app the call belongs to (its grant id)
	 * @param {string} tool @param {any} args @param {string | null} connection */
	async function execAnswer(tool, args, connection) {
		const r = await deps.agent.exec(tool, args, { connection });
		if (r && typeof r === 'object' && r.refused) return fail('refused', String(r.error ?? 'refused'));
		if (isError(r)) return fail('failed', errorText(r));
		return { result: r };
	}

	/**
	 * A scene call waits its turn here. The app it belongs to (`connection`, its grant id) was read from ITS OWN frame
	 * when it was queued and goes into exec with it: a call queued behind another app's never runs as that app.
	 * @param {string} id @param {string} tool @param {any} args @param {string | null} connection
	 */
	function sceneCall(id, tool, args, connection) {
		const job = queue.then(async () => {
			if (!inFlight.has(id) || inFlight.get(id)?.cancelled) return fail('cancelled', 'cancelled');
			const a = await execAnswer(tool, args, connection);
			if ('error' in a) return a;
			const r = a.result;
			// 108 M2: so does a shader's preview on its sample sphere
			if (tool === 'preview_shader' && typeof r?.image_url === 'string') {
				const { image_url, ...rest } = r;
				const shot = image_url ? await deps.encodeShot(image_url) : null;
				return { result: shot ? { ...shot, ...rest } : rest };
			}
			return { result: r };
		});
		queue = job.catch(() => {});
		return job;
	}

	/**
	 * 108 A1: ONE tool call of a handed-over run, checked exactly as a relayed call of the asking app (blocked list,
	 * a tool this tab answers, the tool's own schema, the call's scope), then run by the same exec. Never the
	 * connector's own tools (a run cannot call the connector) and never show {action: "assistant"} (no hand-over from a hand-over).
	 * @param {string} tool @param {any} args @param {'read'|'edit'} scope @param {string | null} connection the hand-over's app
	 * (its frame's grant id): the run's calls act as that app, whatever other app calls meanwhile
	 * @returns {Promise<any>} the tool's own answer, or {error, code}
	 */
	async function innerCall(tool, args, scope, connection) {
		const plain = (/** @type {any} */ a) => ('error' in a ? { error: a.error.message, code: a.error.code } : a.result);
		if (CONNECTOR_BLOCKED_TOOLS.has(tool)) return plain(fail('unknown_tool', '"' + tool + '" is not available through the connector: the person keeps that one.'));
		const scene = sceneTools();
		if (INNER_LEFT_OUT.includes(tool) || Object.prototype.hasOwnProperty.call(BRIDGE_SCHEMAS, tool) || ownTools().includes(tool) || !scene.has(tool))
			return plain(fail('unknown_tool', 'Unknown tool "' + tool + '" for a handed-over run.'));
		const a = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
		const check = validateArgs(scene.get(tool), a);
		if (!check.ok) return plain(fail('invalid_args', 'Invalid arguments for ' + tool + ': nothing ran. ' + check.problems.join('; ') + '.' + wrongInputText(wrongInputHelp(tool, scene.get(tool), a))));
		// the same rule as handle()'s: a photo-mode screenshot is not a read
		if (scope !== 'edit' && ((tool === 'screenshot' && screenshotWrites(check.args)) || (!READ_TOOLS.has(tool) && !personToolReads(tool, check.args)))) return plain(fail('refused', 'This connection has read-only access (session:read), so ' + tool + ' was not run.'));
		const r = plain(withCoerced(await execAnswer(tool, check.args, connection), check.coerced));
		// a photo stays in the tab: the Assistant gets the facts, not the picture
		if (r && typeof r === 'object' && typeof r.image_url === 'string') {
			const { image_url: _drop, ...rest } = r;
			return { ...rest, picture: 'taken (not sent to the Assistant)' };
		}
		return r;
	}

	/** 108 A1: the tools a handed-over run is offered: this tab's tools the asking app may call, minus the left-out ones */
	function innerTools() {
		const scene = sceneTools();
		return (deps.agent.tools() ?? []).filter((t) => {
			const n = nameOf(t);
			return scene.has(n) && !INNER_LEFT_OUT.includes(n) && !BRIDGE_SCHEMAS[n] && !CONNECTOR_SCHEMAS[n];
		});
	}

	/** @param {any} frame @param {any} args */
	async function handOverCall(frame, args) {
		const r = await /** @type {NonNullable<typeof deps.handOver>} */ (deps.handOver).run(args, {
			// every inner call carries the hand-over frame's own app into exec (no tab-wide pin)
			inner: (tool, a) => innerCall(tool, a, frame.scope, typeof frame.connection === 'string' ? frame.connection : null),
			tools: innerTools,
			connection: String(frame.connection ?? ''),
			scope: frame.scope === 'edit' ? 'edit' : 'read'
		});
		if (r && typeof r === 'object' && r.refused) return fail(r.busy ? 'busy' : r.hidden ? 'hidden' : 'refused', String(r.error ?? 'refused'));
		if (isError(r)) return fail('failed', errorText(r));
		return { result: r };
	}

	/** 86-fix N2: the person answers on a card; a cancel (the DO's, Disconnect) takes it down
	 * @param {string} id @param {any} args @param {string | null} connection the call's own app */
	function joinCall(id, args, connection) {
		return /** @type {Promise<any>} */ (
			/** @type {NonNullable<typeof deps.joinSession>} */ (deps.joinSession)(args, {
				connection,
				onCancel: (fn) => {
					const call = inFlight.get(id);
					if (call) call.wake = fn;
				}
			})
		);
	}

	/** 86-fix: read-only, answered from this tab's own scene */
	/** @param {'read'|'edit'} scope a look-only grant gets the person's own pose, nobody else's @param {any} [args] */
	function where(scope, args) {
		if (typeof deps.whereAreUsers !== 'function') return { usersError: 'this tab cannot say where people are' };
		let r;
		try {
			r = deps.whereAreUsers({ pings: args?.pings === true });
		} catch (e) {
			return { usersError: e instanceof Error ? e.message : String(e) };
		}
		// status still answers when the people cannot be read: the reason rides along
		if (isError(r)) return { usersError: String(r.error) };
		if (scope === 'edit') return r;
		// a read scope sees only the person it acts as — their pings too
		const you = r.users.find((/** @type {any} */ u) => u.you);
		return { ...r, users: you ? [you] : [], ...(r.pings ? { pings: r.pings.filter((/** @type {any} */ p) => p.by === you?.id) } : {}) };
	}

	/** the DO cancelled one call @param {string} id */
	function cancel(id) {
		const call = inFlight.get(id);
		if (!call) return;
		call.cancelled = true;
		inFlight.delete(id);
		try {
			call.wake?.();
		} catch {}
	}

	return {
		toolNames,
		cancel,
		/** @param {{id: string, tool: string, args: any, scope: 'read'|'edit', connection?: unknown, malformed?: 'tool'|'args'}} frame */
		handle(frame) {
			const { id, tool } = frame;
			let args = frame.args ?? {};
			// 107b-int-3 (claude:9): a refusal before the call runs leaves through the same look-only scrub as answer()
			const early = (/** @type {any} */ a) => deps.send(answerFrame(id, frame.scope === 'edit' ? a : scrubLookOnly(a, otherIds())));
			// the app this call belongs to, from its own frame: it travels with the call, never read later from shared state
			const connection = typeof frame.connection === 'string' ? frame.connection : null;
			if (inFlight.has(id)) return; // a duplicate id: the first one answers
			if (inFlight.size >= MAX_IN_FLIGHT) {
				early(fail('busy', 'This tab is still working on earlier calls: try again in a moment.'));
				return;
			}
			if (frame.malformed === 'tool') {
				early(fail('unknown_tool', 'That is not a tool name. This tab answers: ' + toolNames().join(', ') + '.'));
				return;
			}
			if (frame.malformed === 'args') {
				early(fail('invalid_args', 'args: must be an object'));
				return;
			}
			if (CONNECTOR_BLOCKED_TOOLS.has(tool)) {
				early(fail('unknown_tool', '"' + tool + '" is not available through the connector: the person keeps that one.'));
				return;
			}
			const scene = sceneTools();
			const bridge = Object.prototype.hasOwnProperty.call(BRIDGE_SCHEMAS, tool);
			const own = ownTools().includes(tool);
			if (!bridge && !own && !scene.has(tool)) {
				// mcp-fix: a listed tool this tab cannot offer right now (no mesh provider): say why, not "unknown"
				const gap = (deps.agent.status()?.missingTools ?? []).find((/** @type {any} */ m) => m?.name === tool);
				if (gap) {
					early(fail('refused', tool + ' is not available in this tab: ' + gap.reason));
					return;
				}
				early(fail('unknown_tool', 'Unknown tool "' + tool + '". This tab answers: ' + toolNames().join(', ') + '.'));
				return;
			}
			const schema = bridge ? BRIDGE_SCHEMAS[tool] : own ? CONNECTOR_SCHEMAS[tool] : scene.get(tool);
			const check = validateArgs(schema, args);
			if (!check.ok) {
				// 1.96: the refusal carries the expected shape of each offending field and one call that passes the schema
				early(fail('invalid_args', 'Invalid arguments for ' + tool + ': nothing ran. ' + check.problems.join('; ') + '.' + wrongInputText(wrongInputHelp(tool, schema, args)) + helpHint(tool, bridge || own)));
				return;
			}
			// 113 row 1: the call runs with "20" / "true" read as meant, and its answer names what was read
			args = check.args;
			const coerced = check.coerced;
			// 104: files {list, read} only read (a look-only grant may call them)
			// 2.0 (AGEN-15): screenshot is a read, its photo mode is not (take_photo never was): the tier is per mode
			const photoShot = tool === 'screenshot' && screenshotWrites(args);
			if (frame.scope !== 'edit' && (photoShot || (!READ_TOOLS.has(tool) && !personToolReads(tool, args)))) {
				early(fail('refused', 'This connection has read-only access (session:read), so ' + (photoShot ? 'screenshot {mode: "photo"}' : tool) + ' was not run.'));
				return;
			}
			// 108 A1: while a handed-over run goes, the app's own edits wait for it (the run is one undo step)
			// 2.0 AGEN-21: the hand-over is show {action: "assistant", assistant: {task | reply}}, answered here (not by the person's show)
			const handOver = !!deps.handOver && tool === 'show' && args?.action === 'assistant';
			if (deps.handOver?.busy() && !handOver && (photoShot || (!READ_TOOLS.has(tool) && !personToolReads(tool, args)))) {
				early(fail('busy', 'busy: the person\'s Assistant is working on a handed-over task, so ' + (photoShot ? 'screenshot {mode: "photo"}' : tool) + ' was not run. Wait for it with show {action: "assistant", assistant: {reply: true}}, then call again.'));
				return;
			}
			inFlight.set(id, { tool, cancelled: false, wake: null, scope: frame.scope });
			try {
				deps.onCallStart?.({ id, tool });
			} catch {}
			/** @type {Promise<any>} */
			const run =
				tool === 'status'
					? Promise.all([
							probeToolCode(),
							deps.openQuestions?.(connection).catch(() => []) ?? Promise.resolve(undefined),
							// plan 90 A1: a task this app handed over (a Free read, answered to that app only)
							typeof args?.delegated === 'string' && deps.delegated ? Promise.resolve(deps.delegated(args.delegated, connection)).catch(() => ({})) : Promise.resolve({})
						]).then(([, q, d]) => ({ result: { ...status(frame.scope, q), ...(args?.users === true ? where(frame.scope, args) : {}), ...d } }))
					: tool === 'screenshot'
						? screenshot(id, args, connection)
						: tool === 'wait_for_edit'
							? waitForEdit(id, args, connection)
							: handOver
								? handOverCall(frame, { ...(args.assistant && typeof args.assistant === 'object' ? args.assistant : {}), ...(args.confirmId !== undefined ? { confirmId: args.confirmId } : {}), ...(args.wait !== undefined ? { wait: args.wait } : {}) })
								: own
									? joinCall(id, args, connection)
									: sceneCall(id, tool, args, connection);
			run.then(
				// 107b-int-3 (claude:9): a look-only reply names nobody but the person, in any field
				(a) => answer(id, withCoerced(a, coerced)),
				(e) => answer(id, fail('failed', e instanceof Error ? e.message : String(e)))
			);
		},
		/** the kill switch (Disconnect, or the link went down): nothing pending runs or answers */
		cancelAll() {
			for (const id of [...inFlight.keys()]) cancel(id);
		},
		inFlight: () => inFlight.size
	};
}
