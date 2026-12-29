// THE WIRE REGISTRY (2.0, NET-01): one row per message type a peer can send us.
//
// A row says which gates a type goes through; every gate reads its column from here, so a new type is
// ONE row plus its shape test (wireValidate.js VALIDATORS) and its applier (peerHandler.svelte.js APPLY).
// tests/unit/wireRegistry.test.js fails when a row has no shape test or no applier, or the other way round,
// and pins the table to the 1.99 gates (tests/unit/fixtures/wire-gates-1.99.json).
//
// Imports nothing: the pure gate modules (lockTrust, rosterTrust, peerRateLimit, ...) and the unit tests read it.
//
// Columns (absent = no / none):
//   layer        'link' = read before the dispatcher and never dispatched; 'gone' = no applier in this build
//   ask          a request: the answer goes to the asker, so `sender` is read as the connection it came on
//   sender       the field handlers read the speaker from: not sent under protocol 2, filled with the connection's peer id on receive (rosterTrust.js)
//   room         scene content: not sent to, and not applied from, a peer standing in another scene (peerScenes.js)
//   heldPrivate  mesh-wide, but not sent while editing privately (peerScenes.js)
//   lock         the field naming the object an edit touches, checked against locks (lockTrust.js)
//   replaces     can replace objects the receiver has (`override`); every id it names is lock-checked
//   create       makes objects: refused from a viewer (objectPermissions.js)
//   rate         'edit' | 'chat': counted against the per-peer limit (peerRateLimit.js)
//   stat         refusals counted per type for the rate notice (peerRateGate.js)
//   agentAnswers false = an AI agent's page never answers this request (peerHandler.svelte.js)
//   stream       presence stream: keeps flowing to a peer in another scene, held for a private one
//   pose         may ride the unordered fast channel (fastChannel.js)
//   budgetExempt a few a second pass whatever the byte budget says (wireBudget.js)
//   presence     'uuid' | 'flow': an applied edit of this type moves the AI's presence marker (agentPresenceCore.js)
//   floor        who may send it at the least: 'anyone' (whatever the role), 'viewer', 'player',
//                'playing' (a player, while in Play); absent = editors (testPlayers/roles.js, cloudPlugin.js)
//   playGuest    a Play guest may send it through the allow-list (playGuestTypes.js)
//   rejoinProof  the rejoin handshake's own messages (rejoinProof.js)
//   agent        the AGENT FAMILY (NET-18): a type only an AI agent's page and the pages that serve it speak. The value is
//                its kind inside the family; `req` / `ask` / `ack` / `ans` / `state` are the steps of one "an agent asks
//                the host" exchange (agentRelays.js). The 14 keep their wire names until the names change (protocol 2)

/**
 * @typedef {{layer?: 'link' | 'gone', ask?: true, sender?: string, room?: true, heldPrivate?: true, lock?: string,
 *   replaces?: true, create?: true, rate?: 'edit' | 'chat', stat?: true, agentAnswers?: false, stream?: true, pose?: true,
 *   budgetExempt?: true, presence?: 'uuid' | 'flow', floor?: 'anyone' | 'viewer' | 'player' | 'playing', playGuest?: true,
 *   rejoinProof?: true, agent?: string}} WireRow
 */

/** Rows in dispatch order (the order the appliers are listed in). @type {Readonly<Record<string, WireRow>>} */
export const WIRE = Object.freeze({
	cloud: {},
	batch: { room: true },
	// the `getstate` FEATURE (wireProto.FEATURES): one ask for every kind in STATE_PULLS. Gates nothing itself: each kind
	// goes back through the whole chain as its own request, so an agent's page and a peer in another scene answer as before
	getstate: { ask: true },
	hosts: {},
	ratelimited: {},
	chat: { sender: 'sender', rate: 'chat', stat: true, floor: 'anyone' },
	getchat: { ask: true },
	chathistory: {},
	info: { sender: 'sender', rate: 'chat', floor: 'anyone' },
	group: { room: true, replaces: true, create: true, rate: 'edit', stat: true, presence: 'uuid' },
	name: { room: true, lock: 'uuid', rate: 'edit', stat: true, presence: 'uuid' },
	move: { room: true, lock: 'uuid', pose: true, presence: 'uuid', floor: 'playing' },
	throw: { room: true, floor: 'playing' },
	hit: { room: true },
	simulate: { sender: 'peerId', room: true, floor: 'playing' },
	simvote: { room: true },
	simhandoff: { room: true },
	jointcreate: { room: true, rate: 'edit' },
	jointdelete: { room: true, rate: 'edit' },
	joints: { room: true },
	getjoints: { ask: true, agentAnswers: false },
	animdata: { room: true, lock: 'uuid', presence: 'uuid' },
	animplay: { room: true },
	animations: { room: true },
	getanim: { ask: true, agentAnswers: false },
	handmodel: { sender: 'peerId', floor: 'player' },
	environment: { room: true },
	music: { room: true },
	soundedits: { room: true },
	scenepanels: { room: true, rate: 'edit' },
	scenephysics: { room: true },
	roomanchor: {},
	getroomanchor: { ask: true },
	manifest: {},
	getproject: { ask: true },
	scenepost: { room: true },
	getscenepost: { ask: true, agentAnswers: false },
	scenebake: { room: true },
	getscenebake: { ask: true, agentAnswers: false },
	transport: { room: true },
	kick: {},
	joinresult: {},
	clockping: { ask: true },
	clockpong: { ask: true },
	patch: { room: true },
	devicenote: { room: true },
	shadergraph: { room: true, lock: 'key' },
	shadergraphdelete: { room: true, lock: 'key' },
	shadergraphs: { room: true },
	getshadergraphs: { ask: true, agentAnswers: false },
	hud: { room: true },
	huddelete: { room: true },
	huds: { room: true },
	gethuds: { ask: true, agentAnswers: false },
	seq: { room: true },
	seqdelete: { room: true },
	seqs: { room: true },
	getseqs: { ask: true, agentAnswers: false },
	ytext: { room: true },
	ytextaw: { room: true },
	getytext: { ask: true, agentAnswers: false },
	photoreq: { rate: 'chat' },
	photores: {},
	photostop: {},
	tpchat: { room: true },
	tpchatdel: { room: true },
	tpchats: { room: true },
	gettpchats: { ask: true },
	tprefs: { room: true },
	hudvalue: { room: true, floor: 'player' },
	hudvalues: { room: true },
	gethudvalues: { ask: true, agentAnswers: false },
	game: { room: true, floor: 'player' },
	gamevarop: { room: true },
	underlay: { room: true },
	underlaydelete: { room: true },
	getunderlays: { ask: true, agentAnswers: false },
	kit: { room: true },
	kitreq: { room: true, playGuest: true },
	bhv: { room: true },
	kitentity: { room: true },
	getkitentities: { ask: true, room: true, agentAnswers: false },
	envpresets: { sender: 'from' },
	matpresets: { sender: 'from' },
	getmatpreset: { ask: true },
	matpresetpart: { sender: 'from' },
	geometry: { room: true, lock: 'uuid', rate: 'edit', presence: 'uuid' },
	sessionproposal: { sender: 'from', room: true },
	sessionanswer: { sender: 'from', room: true },
	drawlive: { room: true },
	drawend: { room: true },
	lockrequest: { room: true },
	unlock: { room: true },
	lockdenied: { room: true },
	lock: { room: true, presence: 'uuid' },
	meshnewer: { room: true },
	lockreject: { room: true },
	lockmode: {},
	scenefiles: {},
	locked: { room: true },
	userdata: {},
	spectator: { sender: 'peerId', floor: 'anyone' },
	camerasettings: { sender: 'peerId' },
	camera: { sender: 'peerId', stream: true, pose: true, floor: 'anyone' },
	sceneaccess: {},
	getobjects: { ask: true, agentAnswers: false },
	// a new guest asks its host for what a third person made before their own link worked (sessionHandshake.sendMissed)
	getmissed: { ask: true, agentAnswers: false },
	objectfile: { room: true, replaces: true, create: true, presence: 'uuid' },
	behavior: { room: true },
	object: { room: true, replaces: true, create: true },
	objectparams: { room: true, lock: 'uuid', presence: 'uuid' },
	duplicate: { room: true, create: true, rate: 'edit' },
	clearscene: { room: true, rate: 'edit' },
	delete: { room: true, lock: 'uuid', rate: 'edit', presence: 'uuid' },
	color: { room: true, lock: 'uuid', rate: 'edit', presence: 'uuid' },
	loading: { room: true },
	disconnected: { budgetExempt: true },
	getnodes: { ask: true, agentAnswers: false },
	nodes: { room: true },
	nodesync: { sender: 'peerId', room: true },
	graphcreate: { room: true, lock: 'uuid', presence: 'uuid' },
	graphdelete: { room: true, lock: 'uuid', rate: 'edit', presence: 'uuid' },
	nodecreate: { room: true, lock: 'graphId', rate: 'edit', presence: 'flow' },
	nodemove: { room: true, lock: 'graphId', presence: 'flow' },
	nodedata: { room: true, lock: 'graphId', presence: 'flow' },
	nodedelete: { room: true, lock: 'graphId', rate: 'edit', presence: 'flow' },
	edgecreate: { room: true, lock: 'graphId', rate: 'edit', presence: 'flow' },
	edgedelete: { room: true, lock: 'graphId', rate: 'edit', presence: 'flow' },
	nodetrigger: { room: true, floor: 'player', playGuest: true },
	gettriggers: { ask: true, agentAnswers: false },
	// LIB-01 (c): the session seed belongs to the scene whose code rolls from it
	seed: { room: true },
	triggers: { room: true, floor: 'player' },
	decalstamp: { room: true },
	clothtear: { room: true },
	breakhit: { room: true },
	particleburst: { room: true },
	flowcursor: { room: true },
	ping: { room: true, floor: 'anyone' },
	assetfile: {},
	assetmissing: {},
	assetstart: {},
	assetchunk: {},
	assetthumb: {},
	getasset: { ask: true },
	module: {},
	volidx: {},
	volthumbs: {},
	volget: {},
	volsave: {},
	volsaveack: {},
	volcancel: {},
	volresolve: {},
	volhash: {},
	meshgenask: { agent: 'mesh.ask' },
	meshgenstate: { agent: 'mesh.state' },
	meshgenreq: { agent: 'mesh.req' },
	meshgenack: { agent: 'mesh.ack' },
	agentsimreq: { agent: 'sim.req' },
	agentsimack: { agent: 'sim.ack' },
	agentconfirmreq: { agent: 'confirm.req' },
	agentconfirmans: { agent: 'confirm.ans' },
	modules: {},
	relink: {},
	linkaway: {},
	fastchan: {},
	getmodulestate: { ask: true },
	peervars: { sender: 'peerId', floor: 'player' },
	colocated: { sender: 'peerId' },
	livecap: {},
	playmode: { sender: 'peerId', floor: 'viewer' },
	atscene: { sender: 'peerId' },
	sceneadopt: { room: true },
	modulestate: {},
	campreview: { sender: 'peerId' },
	filmpose: { sender: 'peerId' },
	lookstate: { sender: 'peerId' },
	annotation: { room: true, rate: 'edit' },
	annotations: { room: true },
	getannotations: { ask: true, agentAnswers: false },
	verts: { room: true, lock: 'uuid', presence: 'uuid' },
	meshgeo: { room: true, lock: 'uuid', rate: 'edit', presence: 'uuid' },
	uvpaint: { room: true, presence: 'uuid' },
	uvpaintend: { room: true },
	meshpaint: { room: true, presence: 'uuid' },
	meshpaintend: { room: true },
	splineedit: { room: true, lock: 'uuid', presence: 'uuid' },
	perflive: {},
	agentlog: { agent: 'log', heldPrivate: true },
	agentundo: { agent: 'undo' },
	agentview: { agent: 'view', floor: 'anyone' },
	connectormute: { agent: 'mute' },
	agentchat: { agent: 'chat' },
	agentpanel: { agent: 'panel' },
	// plan 90 A2: a page's whole busy-marker set (its own rows only), or a person's Cancel to the marker's owner
	busy: { room: true, rate: 'edit' },
	vrhands: { sender: 'peerId', stream: true, pose: true },
	// read by the link layer before the dispatcher (the protocol gate, the rejoin proof)
	refuse: { layer: 'link', budgetExempt: true },
	rjc: { layer: 'link', rejoinProof: true },
	rjp: { layer: 'link', rejoinProof: true },
	rjs: { layer: 'link', rejoinProof: true },
	// no build sends these any more; the rate and presence tables still knew the names at 1.99
	map: { layer: 'gone', rate: 'edit', presence: 'uuid' },
	materials: { layer: 'gone', rate: 'edit', presence: 'uuid' },
});

const own = (/** @type {object} */ o, /** @type {string} */ k) => Object.prototype.hasOwnProperty.call(o, k);

// OBJECT PARAMETERS (2.0, NET-11): an `objectparams` message sets ONE property of one object; `parameter`
// names the kind. One row per kind, in applier order. Every kind goes through the gates of the
// `objectparams` row above (room, lock on `uuid`, presence) and none is rate counted: a per-kind gate
// would be a column here. A kind is ONE row plus its shape test (wireValidate.js PARAM_SHAPES) and its
// applier (commandsHandler.svelte.js PARAM_APPLY); tests/unit/objectParams.test.js fails when a row lacks
// either, or either lacks a row, and pins the list to the 1.99 kinds.
//
// Columns (absent = no):
//   fields  what the kind carries beside `uuid`; absent = ONE field named like the kind (`visible` carries `visible`)
//   slot    its applier reads `slot`, the index of one material of the object (absent = 0)

/** @typedef {{fields?: readonly string[], slot?: true}} ObjectParamRow */

/** @type {Readonly<Record<string, ObjectParamRow>>} */
export const OBJECT_PARAMS = Object.freeze({
	visible: {},
	material: { slot: true },
	materials: { fields: ['payload'] },
	map: { fields: ['map', 'source'], slot: true },
	materialParam: { fields: ['key', 'value'], slot: true },
	materialUnlink: { fields: [] },
	mapSlot: { fields: ['key', 'map'], slot: true },
	texTransform: { fields: ['transform'], slot: true },
	relief: { fields: ['relief'], slot: true },
	normalStrength: { fields: ['value'], slot: true },
	animation: { fields: ['clip', 'playing', 'speed', 'at', 'from', 'fromSpeed', 'fade'] },
	character: {},
	expression: { fields: ['name', 'weight'] },
	clipRefs: { fields: ['clipRefs', 'clipsOff'] },
	animGraph: {},
	attachTo: {},
	animParam: { fields: ['name', 'value', 'at'] },
	castShadow: {},
	receiveShadow: {},
	shading: {},
	subdiv: {},
	modifiers: {},
	physics: {},
	constraints: {},
	lattice: {},
	latticePt: { fields: ['i', 'v'] },
	latticeForm: { fields: ['name', 'seconds'] },
	fluid: {},
	sprite: {},
	layer2d: {},
	cloth: {},
	rope: {},
	breakable: {},
	visitorClick: {},
	surface: {},
	fluidEmitter: {},
	flowPath: {},
	portal: {},
	checkpoint: {},
	textPath: { fields: ['textPath', 'bake'] },
	decal: {},
	splat: {},
	layer: {},
	array: {},
	fluidInteraction: {},
	tags: {},
	variants: {},
	flowFrom: {},
	pick: {},
	lod: {},
	spawnPoint: {},
	origin: {},
	particles: {},
	water: {},
	bubbles: {},
	pour: {},
	wet: {},
	hair: {},
	fur: {},
	device: {},
	camera: {},
	sectionCut: {}, // section-cut: a cut's {on, flip, visitors} (sectionCutCore.js)
	terrainSplat: { fields: ['res', 'bytes'] },
	terrainLayers: {},
	terrainScatter: {},
	measure: {},
	renderOrder: {},
	frustumCulled: {},
});

/** every kind, in applier order */
export const objectParamKinds = () => Object.keys(OBJECT_PARAMS);

/** the fields a kind carries beside `uuid` (its `slot` included); null = a kind this build does not know @param {unknown} kind @returns {string[] | null} */
export function objectParamFields(kind) {
	if (typeof kind !== 'string' || !own(OBJECT_PARAMS, kind)) return null;
	const row = OBJECT_PARAMS[kind];
	return [...(row.fields ?? [kind]), ...(row.slot ? ['slot'] : [])];
}

/** the row of a type this build knows, else undefined (a newer peer's type) @param {unknown} type @returns {WireRow | undefined} */
export function wireRow(type) {
	return typeof type === 'string' && own(WIRE, type) ? WIRE[type] : undefined;
}

/** every type, or those a test picks, in registry order @param {(row: WireRow, type: string) => unknown} [pick] @returns {string[]} */
export function wireTypes(pick) {
	return Object.keys(WIRE).filter((type) => !pick || pick(WIRE[type], type));
}

/** the types the dispatcher applies (everything but the link layer's own and the gone names) */
export const dispatchedTypes = () => wireTypes((row) => !row.layer);

/**
 * A fresh Set of the types whose column is set (or equals `value`). Fresh on purpose: suites delete an entry
 * to measure a gate's counterfactual. @param {keyof WireRow} column @param {unknown} [value] @returns {Set<string>}
 */
export function wireSet(column, value) {
	return new Set(wireTypes((row) => (value === undefined ? row[column] !== undefined : row[column] === value)));
}

/** type -> the column's value, for the types that have one @param {keyof WireRow} column @returns {Record<string, any>} */
export function wireMap(column) {
	/** @type {Record<string, any>} */
	const map = {};
	for (const type of wireTypes((row) => row[column] !== undefined)) map[type] = WIRE[type][column];
	return map;
}

/**
 * The gate table: per type, what each gate does with it. `has` says which types carry a shape test and an
 * applier (the registry holds neither). The wire reference and the 1.99 parity test are both made from this.
 * @param {{validators?: Record<string, unknown>, appliers?: Iterable<string>}} [has]
 */
export function gateTable(has = {}) {
	const applied = new Set(has.appliers ?? dispatchedTypes());
	/** @type {Record<string, Record<string, unknown>>} */
	const table = {};
	for (const type of Object.keys(WIRE).sort()) {
		const row = WIRE[type];
		table[type] = {
			dispatched: applied.has(type),
			validator: !!has.validators && own(has.validators, type),
			room: !!row.room,
			heldPrivate: !!row.heldPrivate,
			lock: row.lock ?? null,
			replacing: !!row.replaces,
			sender: row.ask ? 'sender' : (row.sender ?? null),
			rate: row.rate ?? null,
			stat: !!row.stat,
			agentUnanswered: row.agentAnswers === false,
			stream: !!row.stream,
			pose: !!row.pose,
			budgetExempt: !!row.budgetExempt,
			create: !!row.create,
			presence: row.presence ?? null,
			floor: row.floor ?? null,
			playGuest: !!row.playGuest,
			rejoinProof: !!row.rejoinProof
		};
	}
	return table;
}

/**
 * THE `getstate` FEATURE: the requests one `getstate` stands for, in the order they are answered (the order
 * `requestFullState` sends them toward a peer without the feature). `gettriggers` stays AHEAD of `getnodes`: a node
 * lands in a complete trigger history. `getobjects` is not here: it carries its own fields and leads the burst.
 * A kind added here is asked for by every `getstate` already on the wire, so add only a request with no fields.
 */
export const STATE_PULLS = Object.freeze([
	'gettriggers',
	'getnodes',
	'getannotations',
	'getjoints',
	'getanim',
	'getscenepost',
	'getscenebake',
	'getroomanchor',
	'getshadergraphs',
	'gethuds',
	'gethudvalues',
	'getseqs',
	'gettpchats',
	'getunderlays'
]);
