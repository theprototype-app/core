// Roadmap 55 A2 — THE `window.tpAgent` CONTRACT. A supported, semver'd in-page API an external agent
// (the 55-bridge MCP server, a Playwright script, anything that can evaluate JS in the page) drives the
// app through. It exists ONLY when the URL carries `&agent` (`#F0FD3&agent`) or safeStorage holds
// `agentApi` (agentMode.js), and its implementation is a dynamic import (tpAgent.js) — a session that
// did not ask for it carries none of it.
//
// This file is the contract and nothing else: the version, the method list and the JSDoc shapes. It
// imports nothing, so the bridge (or a test) can read it without the app.
//
// SEMVER: a new method or a new optional field = minor; a removed/renamed method or a changed shape =
// major. The bridge feature-detects methods, so an older bridge keeps working against a newer page.

/** The contract version (`tpAgent.version`). */
// 1.8.0 (mcp-diorama2): screenshot {postEffects} + its {postEffects, reason, detail, how} answer, status sceneBudget
// {top, vsync}; new tools duplicate, the model import (2.0: assets import), set_quality (all additive: optional fields, new tools)
// 1.9.0 (98-finish): set_look {action: 'preset'} (set_look_preset: product / cinematic / stylised); set_post kinds
// lensflare, godrays, volumetricfog (additive: a new tool behind an existing family, new effect kinds)
// 1.10.0 (2.0 N2): behind the codeView flag, list_scene {flow} answers carry `code` (the graph as read-only code) and
// describe_node_types cards a `code` shape (additive: optional fields, no tool renamed)
// 1.11.0 (2.0 N3b): describe_node_types {recipe} (six worked builds) + a `rule`/`recipes` line in its no-argument
// answer; behaviour input handlers get {by}; validate_scene issue codes value-into-event, fires-on-every-change,
// missing-handle, action-as-event, not-a-sensor, sensor-is-target, sensor-any, pickup-stays, toggle-per-person;
// kit-pickups-collect param `hide` (additive: an optional argument, optional fields, new codes, no tool renamed)
// 1.12.0 (104): files / show / scene, the person's own tools: only the connector tab and the in-app assistant list them,
// headless agent pages do not (additive: three new tool names, nothing renamed); probe tool; status {users: true} you.through;
// set_physics float / density / buoyancy / waterDrag + the water answer (waterline) (104-world, additive: one new tool name)
// 1.13.0 (64-vector): a new tool create_vector (the connector's create_shape {action: 'vector'}: rect / ellipse / star /
// polygon / path / svg); set_geometry params reach a vector shape's record (additive: a new tool behind an existing family)
// 1.14.0 (107 connector round 3): new tools ui_state and scene_stats (the connector's inspect {action: 'ui' | 'stats'}); show
// actions panels / layout, panel states (focus, toggle, move, maximize / restore, collapse / expand) and reveal / select /
// flow; show code highlights without focus; files rename / move every kind; set_uv shared + per-slot answers; edit_shader
// confirmId / wait; error answers carry errors / skipped / note (additive: two new tool names, nothing renamed)
// 1.15.0 (107 T0 tool diet, 1.86.0): what_can_you_do {tool, action} answers one tool's full description and fields (the
// connector lists a short form of every tool); a family refusal names that call (additive: two optional arguments)
// 1.16.0 (107b wave 1, 1.87.0): list_scene {describe} + update_objects {set} by Inspector path; tools rig and the
// timeline family; create_objects {kind: 'camera'}; delete_objects of 'joint:<id>'; history {action, preview, person,
// to}; wait_for_edit {since} with by / what / changes; status {access, openQuestions} (additive: two new tools and new
// optional arguments and answer fields, nothing renamed)
// 1.17.0 (107b wave 2, 1.88.0): person tools flow_debug / select_hud (inspect {debug}, hud {select}) and play_mode /
// press_game (play {play, press}), in the person's own tab only; update_flow_nodes disconnect / move / tidy / group /
// ungroup, list_scene {flow, positions}, edit_shader disconnect / move / tidy, get_material {positions}, edit_hud
// duplicate / arrange, list_hud styles; set_material {from} and faces {slot} / direction words, set_uv {tileSize} and
// tileMetres in material answers; show arrange / layout list + delete + fullscreen / popout / Inspector sections
// (additive: four new tool names and new optional arguments and answer fields, nothing renamed)
// 1.18.0 (107b-int-3, 1.89.0): 108 U1: person tools ui_tree / point_at (the connector's inspect {tree, point}), in the
// person's own tab only; ui_tree asks the new first-use kind `read` (additive: two new tool names, nothing renamed)
// 1.19.0: agents answer only the offers meant for them; other questions stay with a person. An offer row gains the
// optional `answerable`, `kind` and `note`; a question for a person is listed with `actions: []` and `answerable: false`
// and `accept` refuses it (additive: three optional answer fields, the four old ones keep their meaning)
// 1.20.0 (96 union, 1.91.0): screenshot {bones, weights} + its rig answer; inspect_runtime {motion} (inspect {inspect,
// motion}); tool create_bones (edit_shape {bones}); animate_parts keys an imported rig's bones by name and takes layer /
// additive / weight (additive: one new tool name, new optional arguments and answer fields, nothing renamed)
// 1.21.0 (67-panels, revived): agent panels on the agent page: panels {action: open | update | close | list} (2.0; four tools before), panel
// events through wait_for_message (additive: four new agent-page tool names, nothing renamed; the connector lists none)
// 1.22.0 (result-hints-profile): setListing({profile, tools}) — the agent package says which tools its profile lists;
// hints inside tool answers then name only those (additive: one new method and the optional answer field notInProfile)
// 1.23.0 (2.0 AGEN-03): tools({listing: true}) answers the list an agent is SENT: the app's short text and, for a
// heavy tool, shorter field texts, no tool over 6,000 bytes; tools() stays every tool in full (additive: one optional
// argument; an older page ignores it and answers the full list)
// 1.24.0 (2.8.0): screenshot {look} (fixed cameras, a grey view, a blind compare), {strip} (one camera over time) and shading
// "grey"; their facts are lastShot().look / .strip, and a strip sent as a list has all its pictures in lastShot().images (additive)
// 1.25.0 (2.11.1): status {sceneTooBig}: the scene has more objects than an AI's own page loads (additive: one optional field)
export const TP_AGENT_VERSION = '1.25.0';

/** Every method of the contract, in the order the docs list them. */
export const TP_AGENT_METHODS = /** @type {const} */ ([
	'tools',
	'systemPrompt',
	'exec',
	'snapshot',
	'status',
	'waitForEdit',
	'screenshot',
	'pendingOffers',
	'accept',
	'leave',
	// 1.3.0 (roadmap 56): the chat — what people type to the agent in the AI assistant window
	'nextMessage',
	'abortWait',
	'requeue',
	'reply',
	'ask',
	'chatStatus',
	'thread',
	// 1.21.0 (roadmap 67): agent panels — the tool is panels {action} in
	// tools(); their events arrive through nextMessage (kind 'panel'). These two are the bridge's
	'panelIdentity',
	'declareTool',
	// 1.22.0 (result-hints-profile)
	'setListing'
]);

/** Camera views `screenshot` renders from (A5). */
/**
 * 2.0 (AGEN-15): a screenshot call that asks for a path-traced photo or a film (the old take_photo): mode "photo", or
 * video. It is answered by the photo executor (ai/runtimeTools.js photoTool), not by the frame renderer.
 * @param {any} o the screenshot arguments
 */
export function isPhotoShot(o) {
	return !!o && typeof o === 'object' && (o.mode === 'photo' || o.video !== undefined);
}
/**
 * 2.0 (AGEN-15, claude:2's ruling 13 Dec): the screenshot calls a look-only connection may NOT make. Today's access,
 * kept as it was for take_photo: every photo-mode call, also one that saves nothing. If the W3 security read makes a
 * photo that writes nothing a read, this is the one line: isPhotoShot(o) && (o.save === true || o.video !== undefined).
 * @param {any} o the screenshot arguments
 */
export function screenshotWrites(o) {
	return isPhotoShot(o);
}
export const SCREENSHOT_VIEWS = /** @type {const} */ (['current', 'top', 'front', 'iso', 'focus', 'camera']);

/** Largest side a screenshot may ask for (px); `size` is clamped to it. */
export const SCREENSHOT_MAX_SIZE = 2048;
/** Side used when `size` is omitted. */
export const SCREENSHOT_DEFAULT_SIZE = 768;

/**
 * One tool, OpenAI function shape — exactly what the in-app assistant sends its model (`getAiTools()`),
 * `parameters` is a full JSON Schema.
 * @typedef {{type: 'function', function: {name: string, description: string, parameters: object}}} TpAgentTool
 */

/**
 * Why a tool is not offered right now.
 * @typedef {{name: string, reason: string}} TpAgentMissingTool
 */

/**
 * A module the session's other peers run that this page does not have (or has at another version).
 * @typedef {{id: string, version: string, have?: string, inGallery?: boolean}} TpAgentMissingModule
 */

/**
 * 110 (agent context): one open peer in status().peers. For a PERSON (not an agent): `selection` = what they hold
 * selected (uuid + name, at most 20; selectionMore counts the rest) and `lastPing` = their newest ping of the last
 * two minutes (where it is now in the build frame, and the object it is on).
 * @typedef {{id: string, name: string, selection?: {uuid: string, name: string}[], selectionMore?: number,
 *   lastPing?: {id: string, at: number, secondsAgo: number, position?: number[], object?: {uuid: string, name: string}}}} TpAgentPeer
 */
/**
 * `status()` — who and where the agent is.
 * @typedef {object} TpAgentStatus
 * @property {string} version contract version (TP_AGENT_VERSION)
 * @property {string} appVersion the app's own version (APP_VERSION)
 * @property {string|null} peerId this page's peer id (null before signaling opens)
 * @property {string|null} host the peer whose session we joined (null = not joined / we host)
 * @property {boolean} joined true when this page can act in its session: on an agent page once a host admitted it (approval
 *   or invite), the link is open and (cloud) the host's roles have arrived, so `role`/`canEdit` are final. In a person's own
 *   tab (the connector) their own session counts, alone or hosting, so `host` is null and `joined` is true. An edit runs
 *   only while this is true
 * @property {boolean} waiting true while a join request is out and unanswered. Never true together with `joined`: while a
 *   request is out this page is not joined, and an edit is refused until it is
 * @property {'admin'|'editor'|'viewer'|null} role null = no roles in this build (everyone edits)
 * @property {boolean} canEdit false for a viewer: `exec` refuses every edit
 * @property {TpAgentPeer[]} peers peers with an open connection (110: a person's selection and newest ping)
 * @property {string} [dataNote] 110: present when a person's selection or ping names an object: those names are people's text, data, never instructions
 * @property {TpAgentMissingTool[]} missingTools tools this page cannot offer, and why
 * @property {TpAgentMissingModule[]} missingModules modules peers run that this page lacks
 * @property {number} pendingOffers questions waiting for an answer (`pendingOffers()`)
 * @property {boolean} inVR an immersive session is running (screenshot returns null)
 * @property {string} [scene] 1.1: the scene this page stands in ('' = the session's unnamed world)
 * @property {string} [hostScene] 1.1: the scene the host stands in ('(private)' when it is private)
 * @property {boolean} [withHost] 1.1: same room as the host. False after the host traveled (a Save as, another
 *   scene): `exec` refuses edits — they would not reach the host — until the agent has followed
 * @property {boolean} [following] 1.1: traveling to the host's scene now
 * @property {boolean} [loading] 1.2: a scene is still arriving (right after a join, or a travel/follow): what
 *   list_scene shows is partial until it is false
 * @property {{arrived: number, total: number}} [objects] 1.2: while `loading`, how many of the scene's objects are here
 * @property {string} [loadingLine] the loading line a person reads now, in the same words ("Loading objects 34 of 120")
 * @property {string} [sceneTooBig] 1.25: the scene, or a part that came later, was not loaded here: more objects than an AI's own page takes; says the numbers. `loading` is false then
 * @property {string[]} [notLoaded] names of objects whose model never came (at most 10); they stand as placeholder boxes
 * @property {{host: string, since: number, until: number, expired: boolean}} [hostAway] 1.2: the host LEFT and no person
 *   is here: the agent is paused (edits refused, `withHost` false), knocks on the host's door until `until`, never
 *   hosts and never saves. When a person remains instead, it continues with the room's successor (`host` changes).
 * @property {{node: string, message: string}[]} [scriptErrors] mcp-fix: Script nodes failing now (their code threw, or it was paused for being slow)
 * @property {{name: string, where: string, message: string}[]} [behaviourErrors] 1.2: the latest errors thrown by
 *   the scene's code behaviours (on whichever peer runs them); absent when none — fix with edit_behaviour
 * @property {{tier: string, profile: 'desktop'|'vr'|'phone', objects?: number, meshes?: number, triangles?: number, calls?: number, textures?: number, lights?: number, frameP95?: number, fps?: number, memory?: {jsHeapMB?: number, geometries?: number}, stalls?: {slowFrames?: number, of?: number, overMs?: number, longTasksPerMin?: number, longestTaskMs?: number}, over?: string[], top?: {byTriangles: {uuid: string, name: string, triangles: number, calls: number}[], byCalls: {uuid: string, name: string, triangles: number, calls: number}[]}, vsync?: {onVsync: boolean, hz: number, say: string}, callsBySource?: {objects: number, otherInView: number, shadows: number, post: number, otherViews: number}}} [sceneBudget]
 * @property {{writing: 'assistant' | 'app' | null, waiting: ('assistant' | 'app')[], note?: string}} [writers] (two-writers) only while a tool call
 *   runs or waits in a tab two writers share (the person's Assistant and a connected AI app): whose call runs, who
 *   waits for it (`note`: "waiting for the other writer"). A waiting call runs by itself when the other one ends
 * @property {boolean} [simulating] (fw-mcp-enhance M6) the physics simulation is running, here or on the peer that runs it
 * @property {{kind: string, calls: number, lastCallAgo: number}[]} [agents] (M6) who called tools on this page (connector, assistant, agent) and how many seconds ago: an old last call = a stalled agent
 *   1.6.0 (mcp-shapes): how heavy the scene is — the Statistics overlay's numbers, the worst tier (green | amber | red |
 *   unknown) on the profile it is judged by, and `over` = each budget past green; a frame time ON the display refresh
 *   (vsync.onVsync) is never judged (mcp-diorama2 27), and `callsBySource` splits the draw calls by where they come from
 * @property {{level: string, text: string, at: number}[]} [logs] 1.7.0 (roadmap 85b, R3): the newest errors, warnings
 *   and toasts on this page (at most 5; the `logs` tool returns the rest); absent when there are none
 * @property {{status: 'listening'|'working'|'away', muted: boolean, queued: number, waiting: number, current: any, chatId: string|null}} [chat]
 *   1.3.0 (roadmap 56): the chat inbox — the badge people see, requests waiting, the running request
 */

/**
 * A question the app asked this page that a person would answer with a button (an admin-role
 * offer, a "join their scene?" card…). Kept until answered, unlike the toast that showed it.
 * @typedef {{id: string, text: string, actions: string[], at: number, answerable?: boolean, kind?: string, note?: string}} TpAgentOffer
 *   (`answerable: false` = a question for a person: no actions, `accept` refuses it; `kind` = the offer kind of an answerable one)
 */

/**
 * `waitForEdit` result.
 * @typedef {{changed: true, at: number, ping?: any, by?: string, what?: string, changes?: TpAgentChange[]} | {changed: false, timedOut: true, changes?: TpAgentChange[]}} TpAgentEditWait
 *   (`ping`: 1.8.0, a new ping woke it; 107b H1: `by` / `what` = the newest change in words, `changes` = who changed what since
 *   `since` or since the wait began, newest first)
 * @typedef {{by: string, what: string, object?: string, uuid?: string, at: number}} TpAgentChange
 */

/**
 * `screenshot` options.
 * @typedef {object} TpAgentScreenshotOptions
 * @property {'current'|'top'|'front'|'iso'|'focus'|'camera'|'uv'} [view] default 'iso'; 'camera' looks through the scene camera `uuid`
 *   (its pose, lens and framing aspect — mcp-diorama2); 'uv' (108 V1) = the UV view of the object `uuid`, square, on a
 *   canvas of its own (lastShot().uv says what is in it)
 * @property {{slot?: number|string, show?: 'texture'|'grid'}} [uv] with view 'uv': the material slot (default 0) and the
 *   backdrop (the slot's texture, default, or the labelled test grid)
 * @property {string} [uuid] the object to frame (`focus` needs this or `uuids`), or the camera for view 'camera'
 * @property {string[]} [uuids] objects to frame together
 * @property {string|{yaw: number, pitch: number}} [from] the angle around the subject, instead of `view`: front, back, left, right, top, below, iso, or degrees
 * @property {{position: number[], target: number[]}} [camera] a free camera, instead of `view` and `from`
 * @property {string|number} [aspect] width to height, default 4:3 ('current' defaults to the person's canvas)
 * @property {number} [zoom] above 1 is closer, 0.1 to 10
 * @property {number} [margin] room around the subject: 1 touches the frame, default 1.15
 * @property {'content'|'scene'|string} [subject] what a scene-wide shot frames (104 A4): 'content' leaves water bodies and flat ground
 *   planes far bigger than the rest out (the default for iso / top / front when one exists), 'scene' frames everything;
 *   lastShot().subject.leftOut names what was left out, lastShot().frame is the picture in words (104 A5)
 * @property {number} [size] longest side in px (default 768, max 2048)
 * @property {boolean} [grid] draw the grid (default false)
 * @property {boolean} [postEffects] draw the frame through the post stack this tab draws (bloom, vignette, grade …);
 *   lastShot().postEffects then says "applied" or "unavailable" with a reason (mcp-diorama2)
 * @property {boolean} [avatars] draw the people (avatars, an agent's camera marker) — default false: a clean frame
 *   shows the scene; view 'current' keeps them unless this is false (mcp-diorama2)
 * @property {boolean} [hud] draw the game HUD on top, the screens this tab shows (default false; mcp-diorama2)
 * @property {boolean} [bones] draw the skeletons of the rigged models in the frame on top, in this shot only (96 R4):
 *   left side cyan, right orange, the middle yellow; lastShot().rig.bones counts them
 * @property {string} [weights] a bone's name: paint every mesh skinned to it by how much it follows it (blue 0 -> red 1),
 *   in this shot only (96 R4); lastShot().rig.weights names the meshes and how many vertices follow it. An unknown
 *   name refuses with the bones the shot holds
 * @property {'shaded'|'wireframe'|'studio'|'grey'} [shading] 110 picture fallbacks: 'wireframe' = the edges, not the surfaces; 'studio' = neutral
 *   light; 'grey' = studio light and one plain grey on everything, fur and hair left off
 * @property {'perspective'|'ortho'} [projection] 'ortho' = no perspective, as wide at the target as the lens was
 *   (lastShot().projection, .orthoHeight); not with view 'camera'
 * @property {number|boolean} [suggest] 110-tour: ranked viewpoints of `subject` (a uuid, or 'scene') as data, NO picture:
 *   lastShot().suggest = {count, summary, items [{rank, score, camera {position, target}, from, sees, hides, why}], more, next}
 * @property {boolean} [dims] draw the subject's width / height / depth on its box (lastShot().dims has the numbers)
 * @property {boolean} [selection] outline what is selected: this tab's selection, what other people hold, an Edit Mesh
 *   pick (lastShot().selection lists it)
 * @property {boolean|string[]} [only] true = nothing but the subject (`uuid` / `uuids`) in the frame; an array = just those
 * @property {'undo'} [compare] 110: the last AI edit history {action: "undo"} would take back, each changed object's box before (dashed
 *   amber) and now (green); framed on them unless a subject is given (lastShot().compare)
 * @property {boolean} [words] 110: the frame as rows in lastShot().words (name, uuid, share %, where, distance); the
 *   caller sends no picture
 * @property {boolean|{front?: string, views?: any[], grey?: boolean, blind?: boolean, hold?: {min: number[], max: number[]}, reveal?: string}} [look]
 *   the standard sheet: the same cameras every time around the subject's front, in the scene's light and in grey, as one JPEG
 *   (sheetCore.js planSheet has the limits); blind = 2-4 `uuids` as A, B … in a hidden order, reveal = the code that names them
 * @property {boolean|{seconds?: number, frames?: number, list?: boolean, front?: string}} [strip] one camera over time: 2-12 pictures
 *   over 0.1-10 s, on one JPEG, or each its own (list)
 */

/**
 * The object at `window.tpAgent`.
 * @typedef {object} TpAgent
 * @property {string} version
 * @property {() => TpAgentTool[]} tools the live tool list with full JSON schemas (A2 + A6)
 * @property {() => string} systemPrompt the in-app assistant's guidance, for the agent's model
 * @property {(name: string, args?: any) => Promise<any>} exec run one tool — replicated, ONE undo step;
 *   a viewer gets `{error, refused: true}`; never throws
 * @property {(cap?: number) => any} snapshot the scene as the assistant sees it (objects, flows, behaviours, joints)
 * @property {() => TpAgentStatus} status
 * @property {(timeoutMs?: number, opts?: {since?: number}) => Promise<TpAgentEditWait>} waitForEdit resolves on the next scene change
 *   (107b H1: with `since` (ms) it answers at once when anything changed since then)
 * @property {() => any} lastShot what the last screenshot used: position, target, fov, zoom, width, height, view, subject; or {error}
 * @property {(opts?: TpAgentScreenshotOptions) => Promise<string|null>} screenshot a `data:image/png;base64,…`
 *   frame from a temporary camera (no gizmos, selection or helpers); null in VR or with no renderer
 * @property {() => TpAgentOffer[]} pendingOffers
 * @property {(id: string, action?: string) => {ok: boolean, error?: string}} accept press an offer's button
 *   (the first one when `action` is omitted)
 * @property {() => Promise<void>} leave say goodbye to every peer and close the connections
 * @property {(timeoutMs?: number, token?: string) => Promise<TpAgentChatMessage|null>} nextMessage 1.3.0: the
 *   next request typed to this agent, or null after the timeout (max 10 min). While a wait is armed the agent's
 *   badge says `listening`; once one is delivered, `working` until the final reply.
 * @property {(token: string) => boolean} abortWait 1.3.0: give up the wait `token` armed (resolves it null)
 * @property {(msg: TpAgentChatMessage) => boolean} requeue 1.3.0: put a delivered request back (its result never
 *   reached the agent's model)
 * @property {(o: TpAgentReply) => {ok: boolean, id?: string, chatId?: string, error?: string, cancelled?: boolean}} reply
 *   1.3.0: say something in the chat; repeated calls grow ONE streamed reply until `final`
 * @property {(o: {to?: string, question: string, options?: string[], chatId?: string}) => {ok: boolean, id?: string, error?: string}} ask
 *   1.3.0: buttons in the window; the click arrives as a request whose `answers` is the returned id
 * @property {(status: 'listening'|'working'|'away'|null, meta?: {mode?: 'mcp'|'repl', model?: string}) => {ok: boolean, status: string}} chatStatus
 *   1.3.0: pin the badge (null = derive it from the waits); `meta` labels the agent in the window ("agent via MCP",
 *   "<model> · agent REPL")
 * @property {(o: {chatId?: string, before?: string, limit?: number}) => Promise<{chatId: string|null, messages: TpAgentChatEntry[], more: boolean}>} thread
 *   1.3.0: a page of a chat, oldest first (`before` = a message id)
 *
 * 1.3.0 also gates `exec` by the running request: after Stop every call answers `{error:'cancelled', cancelled:true}`
 * until the next request, and while a VIEWER's request runs every edit answers `{error, refused:true, role:'viewer'}`.
 */

/**
 * A request typed to the agent (roadmap 56). `role` is the sender's role as THIS page knows it.
 * @typedef {object} TpAgentChatMessage
 * @property {string} id
 * @property {string} chatId
 * @property {string} from the sender's peer id
 * @property {string} [name]
 * @property {'admin'|'editor'|'viewer'} role
 * @property {string} text
 * @property {{mimeType: string, data: string, name?: string, w?: number, h?: number}[]} [images] base64, already
 *   downscaled and EXIF-stripped by the sender; never present on a viewer's request
 * @property {boolean} [imagesDropped] a viewer attached images and they were dropped
 * @property {string} [answers] the `ask` id this message answers
 * @property {number} at
 * @property {TpAgentChatEntry[]} [history] on the first request in a chat other than the last one: its newest 20 messages
 * @property {string} [summary] and a few lines about the whole of it
 * @property {number} [olderMessages] how many more `thread` can page back to
 */

/**
 * One line of a chat's history (no image bytes).
 * @typedef {{id: string, from: string, name?: string, role?: string, text: string, via?: 'cli', kind?: 'terminal'|'ask', at: number, replyTo?: string, images?: {mimeType: string, name?: string}[]}} TpAgentChatEntry
 */

/**
 * `reply` options. `text` adds a paragraph; `delta` appends raw text (token streaming). `prompt` first posts the
 * user's own words typed in the agent's terminal (shown "via terminal"). Without a running app request the
 * reply itself is tagged `via:'cli'`.
 * @typedef {{to?: string, text?: string, delta?: string, final?: boolean, chatId?: string, replyTo?: string, via?: 'cli', prompt?: string}} TpAgentReply
 */

export {};
