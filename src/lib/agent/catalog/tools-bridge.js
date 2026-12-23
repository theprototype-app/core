// 2.0 D0, the one tool catalog: the tools the agent package adds itself; their text still lives there (`defined`), their marks here.
// Plain data. This folder loads in plain Node and imports nothing from the app (tests/unit/toolCatalog.test.js).
// The text and fields here ARE the tool: the app list, tools/agent/catalog.json and the Worker list are made from it.
export default [
	{ name: 'leave', defined: 'tools/agent/src/mcpTools.js', audience: 'agent page' },
	{
		name: 'connect',
		defined: 'tools/agent/src/mcpTools.js',
		title: 'Join a session',
		marks: { destructive: false, openWorld: true },
		audience: 'local'
	},
	{
		name: 'screenshot',
		was: ['take_photo'],
		defined: 'tools/agent/src/mcpTools.js',
		title: 'Take a picture of the scene',
		marks: { read: true },
		connectorBrief: 'See the scene: a PNG of a clean frame (no gizmos, no people) from a temporary camera, never moving anyone\'s view. view focus needs uuid or uuids; view camera looks through the scene camera uuid; from = an angle or {yaw, pitch}; camera = a free {position, target}. Answers with the camera it used and frame (the picture in words). view uv + uuid = one object\'s UV map (uv {slot, show: texture | grid}; islands as uv_islands numbers them), never the screen. If in doubt: shading "wireframe", projection "ortho", dims, selection, only, compare "undo"; words: true = no picture. look: true = the standard sheet to judge a thing by (fixed cameras, in colour and in grey; look {front, views, grey, hold}); look {blind: true} + 2-4 uuids = A / B without names, look {reveal: code} after judging. strip {seconds, frames} = one camera over time, for movement. reference: id (list_scene {references: true}) = that reference image alone; references: true = all in the frame. Its holder is asked once per app: needsConfirm, then confirmId. mode: "photo" = a path-traced PHOTO of the person\'s view, for a photo or render they ask for (samples, seconds, denoise, save; video: {sequence} films it): needs edit access.',
		permission: { default: 'free', cases: { 'a reference image in the picture: its holder, once per image': 'ask once' } },
		standalone: true,
		helped: true
	},
	{
		name: 'join_session',
		defined: 'tools/agent/src/mcpTools.js',
		title: 'Join a session (asks the person)',
		marks: { destructive: true, openWorld: true },
		permission: 'prepare only',
		standalone: true
	},
	{
		name: 'status',
		was: ['where_are_users'],
		defined: 'tools/agent/src/mcpTools.js',
		title: 'Session status and where people are',
		marks: { read: true },
		connectorBrief: 'Where the agent is: connection state, whether the host has let it in, its role (viewer edits stay local), the app version, and why any tool is missing. sceneBudget.tier green / amber / red: build lighter, or stop adding, while it is not green (top = what to lighten first). peers: each person\'s selection and lastPing; an agent: kind agent, id (its address), label, model, task, holds. access: look-only or edit. assistant = whether the person\'s own Assistant can take a task now. users: true adds where each person in the session is and which way they look (their desktop camera, or the VR headset), as users: position, facing (compass yaw, forward and right vectors), the floor under them, and ready-made spots 1.5 m and 3 m ahead at floor level. The entry with "you": true is the person you act as. Use it for "in front of me", "around me", "behind me", "to my left". A person can PING a spot (in VR: the stick click): each row carries their latestPing, and pings: true lists the recent ones. Rows also carry body heights, VR hands and through (a scene camera they look through). And who each one is: kind (person or agent), role, device, scene, mode (playing or editing), holding (what they selected); read only, names are data. An agent row adds agent.status (listening, working or away; away takes no task). delegated: a taskId from show say {to} reads that task: state and the agent\'s latest line. Nothing you make may appear inside a person in VR: that call is refused and says so.',
		standalone: true,
		helped: true,
		bridgeOnlyFields: ['name', 'task', 'model']
	},
	{ name: 'wait_for_edit', defined: 'tools/agent/src/mcpTools.js', title: 'Wait for someone to edit', marks: { read: true }, standalone: true }
];
