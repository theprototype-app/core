// Plan 116: THE COMMUNITY INSTALL PATH. The only way a kit's bytes reach this device's scene and library.
//
// 1. Entry: Add in the listing view (`requestKitInstall`, ids only, fixed at the press) or an AI proposal
//    (`proposeKit`, registered on cloudHooks.setKitProposer). A `#kit=` link only opens the listing (appStore).
// 2. The version record comes from the provider's own list, the bytes from `fetchBundle` (two channels).
// 3. readBundle, bundleDigest == the record's digest, validateBundle, item / owner / version / kind == the record,
//    the deny-list names neither the digest nor a piece (installCore.checkKit). Any failure: nothing is written.
// 4. The card (KitInstallCard.svelte, its own component: never askPerson) is built from the record and the verified
//    files only, and answers only to the person's own press.
// 5. Add: files through addItemFromBytes (each hashed from its bytes, no hash passed in), nodes into the scene's node
//    library under their by- ids with the display-only `from` tag, the part as ONE group, panels through the panel
//    import (held until the person's Allow), all as ONE undo step "Add <name>".
// 6. Needs: an official module that is missing gets the existing offer after the card.
//
// The kit's code stays foreign on every device: nothing here marks it as made here.

import { noteKitCode, codeTextsOf, KIT_TEXTS } from '../sandbox/madeHere.js';
import { forgetScriptCompiles } from '../scriptRuntime.js';
import { get, writable } from 'svelte/store';
import * as THREE from 'three';
import { readBundle, bundleDigest, validateBundle } from './bundleCore.js';
import * as I from './installCore.js';
import { libraryProvider, setKitProposer, rolesInfo } from '../cloudHooks';
import { peers, showToast, userdata, communityArrivals, kitInstallWanted } from '../../stores/appStore';
import { objectsGroup, orbitControls, isLocked, pokeScene } from '../../stores/sceneStore';
import { APP_VERSION } from '../version.js';
import { inflateSharedGeometries } from '../sharedGeometry.js';
import { inflateSharedPictures } from '../sharedPictures.js';

/**
 * The open card, or null. One at a time: a request while one is open (or being prepared) answers 'busy'.
 * `answer` is called by the card component with the person's choice; it is not exported to anything else.
 * @type {import('svelte/store').Writable<null | {id: number, item: string, model: any, code: {file: string, text: string}[], armAt: number}>}
 */
export const kitCard = writable(null);

/** @type {null | {id: number, resolve: (a: 'add' | 'notnow') => void}} */
let open = null;
let preparing = false;
let cardSeq = 0;

/**
 * The card component's only way to answer. A press counts only when the browser says the person made it
 * (`isTrusted`), on the card that is showing, after it armed. @param {number} id @param {'add' | 'notnow'} choice
 * @param {Event | null | undefined} event @returns {boolean} whether the answer was taken
 */
export function answerKitCard(id, choice, event) {
	if (!open || open.id !== id || !(event instanceof Event) || event.isTrusted !== true) return false;
	const card = get(kitCard);
	if (!card || card.id !== id || performance.now() < card.armAt) return false;
	if (choice !== 'add' && choice !== 'notnow') return false;
	const { resolve } = open;
	open = null;
	kitCard.set(null);
	resolve(choice);
	return true;
}

/** may this person add to the scene at all (a Viewer cannot; a locked scene cannot change) */
function mayAdd() {
	/** @type {any} */
	const ri = get(rolesInfo);
	return ri?.myRole !== 'viewer' && get(isLocked) !== true;
}

/** @param {string} code @param {string} [why] */
const refused = (code, why = '') => {
	if (why) console.log('kit not added:', code, why);
	return { result: /** @type {const} */ ('refused'), code, text: I.refusalText(code) };
};

/** the deny-list the provider can give (typeof-probed), as a set of hashes @param {any} provider @param {any} record @param {string} item */
async function deniedHashes(provider, record, item) {
	const out = new Set();
	if (Array.isArray(record?.denied)) for (const h of record.denied) if (typeof h === 'string') out.add(h);
	if (typeof provider?.denied === 'function') {
		const list = await provider.denied(item);
		if (Array.isArray(list)) for (const h of list) if (typeof h === 'string') out.add(h);
	}
	return out;
}

/** top-level `from` tags in the scene (the kits it runs) */
function sceneTags() {
	const group = get(objectsGroup);
	return (group?.children ?? []).map((/** @type {any} */ o) => (o.userData && Object.hasOwn(o.userData, 'from') ? o.userData.from : null));
}

/**
 * Fetch, verify and prepare a kit; nothing is written. @param {{item: string, version: string, versionId: string, as: string}} ask
 * @returns {Promise<{ok: false, out: any} | {ok: true, kit: any}>}
 */
async function prepare(ask) {
	/** @type {any} */
	const provider = get(libraryProvider);
	if (!provider || typeof provider.get !== 'function' || typeof provider.versions !== 'function' || typeof provider.fetchBundle !== 'function') return { ok: false, out: refused('unavailable') };
	const listing = await provider.get(ask.item);
	if (!listing || typeof listing !== 'object' || listing.id !== ask.item) return { ok: false, out: refused('removed', 'listing') };
	if (listing.hold) return { ok: false, out: refused('review') };
	const pick = I.pickVersion(await provider.versions(ask.item), ask);
	if (!pick.ok) return { ok: false, out: refused(pick.code, 'version') };
	const record = pick.record;
	const raw = await provider.fetchBundle(record.id);
	const bytes = raw instanceof Uint8Array ? raw : raw instanceof ArrayBuffer ? new Uint8Array(raw) : null;
	if (!bytes) return { ok: false, out: refused('mismatch', 'bytes') };
	const read = await readBundle(bytes);
	const digest = read.ok ? await bundleDigest(read.files) : '';
	const validation = read.ok ? await validateBundle(read.files) : null;
	const denied = await deniedHashes(provider, record, ask.item);
	const check = I.checkKit({ listing, record, read, digest, validation, denied, appVersion: APP_VERSION });
	if (!check.ok) return { ok: false, out: refused(check.code, check.why) };
	const manifest = check.manifest;
	if (!I.asFits(ask.as, manifest.kind)) return { ok: false, out: refused('mismatch', 'kind for ' + ask.as) };
	if (ask.as !== 'scene') return { ok: false, out: refused('later') };
	const running = I.kitsRunning(sceneTags());
	if (running.size >= I.MAX_KITS && !running.has(listing.id)) return { ok: false, out: refused('full') };
	const from = I.fromTag(listing, record, digest);
	const { hashOf } = await import('../nodes/library/libraryState.js');
	const nodes = I.nodeEntries(manifest, read.files, hashOf, from);
	if (!nodes) return { ok: false, out: refused('mismatch', 'node text') };
	const dec = new TextDecoder();
	/** @type {{file: string, text: string}[]} */
	const code = [];
	for (const [path, b] of read.files) {
		if (path.startsWith('nodes/')) code.push({ file: path, text: dec.decode(b) });
		else if (path.startsWith('panels/')) {
			try {
				code.push({ file: path, text: String(JSON.parse(dec.decode(b)).script ?? '') });
			} catch {
				return { ok: false, out: refused('mismatch', 'panel json') };
			}
		}
	}
	// code inside the part or scene data (scripts in object graphs, behaviours, HUD code) is listed and counted too
	const listed = new Set(code.map((c) => c.text));
	for (const n of Object.values(nodes)) listed.add(String(/** @type {any} */ (n)?.code ?? ''));
	let scripts = 0;
	for (const f of ['part.json', 'session.json']) {
		const b = read.files.get(f);
		if (!b) continue;
		try {
			/** @type {{capped?: boolean}} */
			const flag = {};
			const inner = I.innerCode(f, JSON.parse(dec.decode(b)), listed, flag);
			// more code than the card can list in full: not added (the card must show all of it)
			if (flag.capped) return { ok: false, out: refused('mismatch', 'code count') };
			scripts += inner.length;
			code.push(...inner);
		} catch {
			return { ok: false, out: refused('mismatch', f) };
		}
	}
	return { ok: true, kit: { listing, record, digest, manifest, files: read.files, from, nodes, code, scripts } };
}

/** a namer: "Mesh booleans" for an official id, the id itself otherwise */
async function moduleNames() {
	try {
		const m = await import('../moduleIntegrity');
		return (/** @type {string} */ id) => String(m.officialEntry(id)?.name || id);
	} catch {
		return (/** @type {string} */ id) => id;
	}
}

/** a part element as the object loader reads it (a bare object row is wrapped) @param {any} el */
const asElement = (el) => (el && typeof el === 'object' && el.object && typeof el.object === 'object' ? el : { metadata: { version: 4.6, type: 'Object', generator: 'Object3D.toJSON' }, object: el });

/** at the Add press: the listing, its version and the deny-list again (no bundle fetch) @param {any} kit */
async function stillListed(kit) {
	try {
		/** @type {any} */
		const provider = get(libraryProvider);
		if (!provider || typeof provider.get !== 'function' || typeof provider.versions !== 'function') return false;
		const listing = await provider.get(kit.listing.id);
		if (!listing || listing.id !== kit.listing.id || listing.hold) return false;
		const list = await provider.versions(kit.listing.id);
		const record = (Array.isArray(list) ? list : []).find((/** @type {any} */ r) => r && r.id === kit.record.id);
		if (!record || record.yanked) return false;
		const denied = await deniedHashes(provider, record, kit.listing.id);
		return !I.namedByDenyList(kit.manifest, kit.digest, denied);
	} catch {
		return false;
	}
}

/**
 * The person pressed Add: the kit's checked code texts (node files, panel scripts, every `code` inside its
 * part) run in THIS kit's own slot on this device: its own runtime, budget, storage and reach.
 * @param {any} kit
 */
function noteKit(kit) {
	const dec = new TextDecoder();
	/** @type {string[]} */
	const texts = (kit.code ?? []).map((/** @type {any} */ c) => String(c.text ?? ''));
	for (const n of Object.values(kit.nodes ?? {})) texts.push(String(/** @type {any} */ (n)?.code ?? ''));
	for (const f of ['part.json', 'session.json']) {
		if (!kit.files?.has?.(f)) continue;
		try {
			const inner = codeTextsOf(JSON.parse(dec.decode(kit.files.get(f))));
			if (inner.capped) return false;
			texts.push(...inner.texts);
		} catch {
			// validated before the card; a text that does not parse has no code to record
		}
	}
	// each text once (the card's rows and the data walk name the same scripts), empty ones never
	const own = [...new Set(texts.filter((t) => t.trim()))];
	if (own.length > KIT_TEXTS) return false;
	noteKitCode(own, String(kit.listing?.id ?? ''), String(kit.from?.name || kit.manifest?.name || ''));
	// a text this page already compiled in the shared slot (a peer's copy) compiles again in the kit's own
	forgetScriptCompiles();
	return true;
}

/**
 * Write a verified kit into the scene as ONE undo step. @param {any} kit
 * @returns {Promise<string[]>} the parts that did not go in (plain words), [] when everything did
 */
async function write(kit) {
	const [hist, explorer, lib, nodesHandler, sessionZip, guard, slots, panels] = await Promise.all([
		import('../history'),
		import('../explorer'),
		import('../nodes/library/libraryState.js'),
		import('../nodesHandler'),
		import('../sessionZip'),
		import('../loadGuard.js'),
		import('../slotGroups.js'),
		// the panel layer's existing lazy entry (a new import() target would be a build file of its own)
		import('../agentPanels.js')
	]);
	/** @type {string[]} */
	const missed = [];
	const dec = new TextDecoder();
	const name = kit.from.name || kit.manifest.name;
	hist.beginHistoryBatch();
	try {
		// files: each hashed here from its own bytes (no hash is passed in)
		let index = [];
		try {
			index = kit.files.has('assets/index.json') ? JSON.parse(dec.decode(kit.files.get('assets/index.json'))) : [];
		} catch {
			index = [];
		}
		for (const a of kit.manifest.contents.assets ?? []) {
			const bytes = kit.files.get(`assets/${a.hash}.${a.ext}`);
			if (!bytes) continue;
			const row = Array.isArray(index) ? index.find((/** @type {any} */ r) => r?.hash === a.hash) : null;
			const label = I.plain(row?.name, 120) || a.hash.slice(0, 8) + '.' + a.ext;
			await explorer.addItemFromBytes(bytes.slice().buffer, label, null, {});
		}
		// nodes: the scene's node library under their by- ids (an existing key is never replaced)
		if (Object.keys(kit.nodes).length) {
			lib.addToNodeLibrary(kit.nodes);
			nodesHandler.shareNodeLibrary();
		}
		// the part: ONE group carrying the display-only tag, at the view's centre
		if (kit.files.has('part.json')) {
			let part = JSON.parse(dec.decode(kit.files.get('part.json')));
			try {
				// repeated meshes and pictures come back where they were used, as in a scene file (format/open.js)
				part = inflateSharedPictures(inflateSharedGeometries(part));
			} catch {
				missed.push('objects that take too much room when they are opened');
				part = { ...part, objects: [] };
			}
			const root = get(objectsGroup);
			if (root) {
				const group = new THREE.Group();
				group.name = name;
				group.userData.from = { ...kit.from };
				/** @type {any} */
				const target = get(orbitControls);
				if (target?.target?.isVector3) group.position.copy(target.target);
				/** @type {Map<string, string>} */
				const uuidMap = new Map();
				for (const el of Array.isArray(part.objects) ? part.objects : []) {
					let object;
					try {
						object = guard.parseCheckedObject(asElement(el), 'file', 'import');
					} catch {
						missed.push('an object the load check refused');
						continue;
					}
					group.add(object);
				}
				group.traverse((/** @type {any} */ node) => {
					const fresh = crypto.randomUUID();
					uuidMap.set(node.uuid, fresh);
					node.uuid = fresh;
				});
				root.add(group);
				const { recordObjectPresence } = hist;
				recordObjectPresence('create', group);
				/** @type {any} */
				const peer = get(peers);
				if (peer) peer.send({ type: 'object', element: slots.objectToJSON(group) });
				pokeScene();
				sessionZip.carryObjectDocuments(part, uuidMap);
			}
		}
		// panels: through the panel import, so a kit's panel is held until the person's own Allow
		for (const p of kit.manifest.contents.panels ?? []) {
			const bytes = kit.files.get(`panels/${p.id}.json`);
			if (!bytes) continue;
			try {
				const doc = JSON.parse(dec.decode(bytes));
				const r = panels.scenePanelsDebug.importScenePanel(panels.serializeTppanel({ spec: doc.spec, values: {}, script: String(doc.script ?? '') }));
				if (r.error) missed.push('a panel (' + I.plain(r.error, 80) + ')');
			} catch {
				missed.push('a panel');
			}
		}
	} finally {
		hist.endHistoryBatch(('Add ' + name).slice(0, 80));
	}
	return missed;
}

/** after the card: offer each official module the kit needs; say which need will not work @param {any} kit */
async function offerNeeds(kit) {
	const needs = (kit.manifest.needs?.modules ?? []).map((/** @type {any} */ r) => String(r.id));
	if (!needs.length) return;
	const [integrity, offer] = await Promise.all([import('../moduleIntegrity'), import('../meshBoolean')]);
	const deps = await offer.appOfferDeps();
	for (const id of needs) {
		if (!integrity.officialEntry(id)) {
			showToast('Part of ' + (kit.from.name || 'this kit') + ' will not work: it needs a module ' + 'ThePrototype does not have.');
			continue;
		}
		await offer.offerOfficialModule(id, { need: kit.from.name || 'this kit' }, deps);
	}
}

/**
 * THE ENTRY for a press in the library (and, through proposeKit, for an AI's proposal). Ids only; the record, the bytes
 * and every word of the card are fetched and made here.
 * @param {{item: string, version: string, versionId?: string, as?: string}} ask
 * @param {{by?: string}} [opts] `by`: the app that proposed it (fixed by proposeKit, never from a tool's text)
 * @returns {Promise<{result: 'added' | 'declined' | 'busy' | 'refused', code?: string, text?: string}>}
 */
export async function requestKitInstall(ask, opts = {}) {
	const a = I.readAsk(ask);
	if (!a.ok) return refused('mismatch', 'ask');
	if (open || preparing) return { result: 'busy' };
	if (!mayAdd()) return refused('viewer');
	preparing = true;
	/** @type {any} */
	let prep;
	try {
		prep = await prepare(a);
	} catch (e) {
		console.warn('kit prepare failed:', e);
		prep = { ok: false, out: refused('unavailable') };
	} finally {
		preparing = false;
	}
	if (!prep.ok) return prep.out;
	if (open) return { result: 'busy' };
	const kit = prep.kit;
	const model = I.cardModel({ listing: kit.listing, record: kit.record, manifest: kit.manifest, as: a.as, by: opts.by ?? '', scripts: kit.scripts ?? 0, moduleName: await moduleNames() });
	const id = ++cardSeq;
	/** @type {Promise<'add' | 'notnow'>} */
	const answer = new Promise((resolve) => (open = { id, resolve }));
	kitInstallWanted.set(true);
	kitCard.set({ id, item: kit.listing.id, model, code: kit.code, armAt: performance.now() + I.ARM_MS });
	const choice = await answer;
	if (choice !== 'add') return { result: 'declined' };
	if (!mayAdd()) return refused('viewer');
	// the card may have stayed open: a version taken down or deny-listed since is not written
	if (!(await stillListed(kit))) return refused('removed');
	if (!noteKit(kit)) return refused('mismatch', 'too much code');
	const missed = await write(kit);
	showToast(I.sceneLine(kit.from) + (missed.length ? '. Not added: ' + missed.join(', ') + '.' : ''));
	void offerNeeds(kit).catch((e) => console.log('kit needs offer failed', e));
	return { result: 'added' };
}

const gate = I.proposalGate();

/**
 * An AI's proposal (cloudHooks.setKitProposer). The person's card shows; the answer is what THEY pressed. At most three
 * in ten minutes, never one the person said Not now to in this session; refusals go back as codes only.
 * @param {{item: string, version: string, by: string}} p
 * @returns {Promise<'added' | 'declined' | 'busy' | {refused: string}>}
 */
export async function proposeKit(p) {
	const item = typeof p?.item === 'string' ? p.item : '';
	const version = typeof p?.version === 'string' ? p.version : '';
	const by = I.plain(typeof p?.by === 'string' ? p.by : '', 40) || 'An AI';
	const g = gate.check(item);
	if (g === 'declined') return 'declined';
	if (g === 'busy') return 'busy';
	if (open || preparing) return 'busy';
	gate.took(item);
	const out = await requestKitInstall({ item, version, as: 'scene' }, { by });
	if (out.result === 'added') return 'added';
	if (out.result === 'busy') return 'busy';
	if (out.result === 'declined') {
		gate.declined(item);
		return 'declined';
	}
	return { refused: I.seamCode(out.code ?? '') };
}
setKitProposer(proposeKit);

/** the sender's name as this device knows it @param {string} peerId */
function nameOf(peerId) {
	const row = /** @type {any[]} */ (get(userdata)).find((u) => u[0] === peerId);
	return (row && row[1]) || 'Someone';
}

/**
 * A peer added a kit: this device makes the toast's words itself from the library (the listing it fetches and a
 * version whose digest equals the tag's); unverified = "code by someone else". The sender's words are never shown.
 * @param {{peer: string, from: any}} row
 */
export async function toastArrival(row) {
	const f = I.readFrom(row?.from);
	/** @type {any} */
	const provider = get(libraryProvider);
	let verified = null;
	if (f && provider && typeof provider.get === 'function' && typeof provider.versions === 'function') {
		try {
			verified = I.verifyFrom(f, await provider.get(f.item), await provider.versions(f.item));
		} catch {
			verified = null;
		}
	}
	showToast(I.peerToast(nameOf(row?.peer), verified));
}

/** drain the arrivals queue (the card component subscribes) */
export function drainArrivals() {
	const rows = get(communityArrivals);
	if (!rows.length) return;
	communityArrivals.set([]);
	for (const row of rows) void toastArrival(row);
}
