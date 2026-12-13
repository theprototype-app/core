// 2.0 D0, the one tool catalog: the guidance lines. claude.ai drops a server's instructions, so every line that matters is
// repeated in the description of the tools it is about (`on`; 'EDITS' = every tool that edits). `when` = the tool that
// must exist for the line to appear at all (default: the first of `on`). `standing` = it holds for the whole conversation.
// Plain data. This folder loads in plain Node and imports nothing from the app (tests/unit/toolCatalog.test.js).
export default [
	{
		line: 'You are building in the person\'s own open theprototype.app tab: a live, shared 3D scene. Every change shows for everyone in the session and can be undone.',
		on: ['status', 'what_can_you_do'],
		standing: true
	},
	{
		line: 'This may be a VOICE conversation: answer in one or two short spoken sentences and say what changed in plain words ("Added three trees by the fire"). Never read out uuids, lists of numbers or JSON.',
		on: ['status', 'what_can_you_do'],
		standing: true
	},
	{
		line: 'If a tool says the tab is closed or not connected, tell the person to open theprototype.app, open the AI window and turn on AI building, then wait; do not retry in a loop.',
		on: ['status', 'list_scene'],
		standing: true
	},
	{ line: 'Call status first: it says whether you may edit (a viewer can only look).', on: ['status'], standing: true },
	{
		line: 'When the person says "undo that" or "take that back", call history {action: "undo"}; if it refuses, say who changed what.',
		on: ['history'],
		standing: true
	},
	{
		line: 'You act as this person in their own tab: status "you" is them (their peer id, name and role); the other users are everyone else.',
		on: ['status'],
		when: 'join_session',
		standing: true
	},
	{ line: 'Call list_scene before editing so you use real uuids; batch many objects into one call.', on: ['list_scene', 'update_objects'] },
	{
		line: 'For "in front of me", call status {users: true} and build at the spots it gives, facing the person (face_user: true). For "here" or "this", build at the person\'s latest ping: at: {ping: "latest"}; ask them to ping (Ctrl+Alt+click, or Ping in the menu) if they have none.',
		// 2.0 AGEN-13: status {users: true} says where the person is only in a person's tab (the connector)
		on: ['status'],
		when: 'join_session'
	},
	{ line: 'For "give me a flashlight" or another prop, make the object, then attach_to_user to the person who asked.', on: ['attach_to_user'] },
	{
		line: 'Motion and interaction are flow nodes (create_flow_nodes); call describe_node_types before wiring edges.',
		on: ['create_flow_nodes', 'describe_node_types'],
		when: 'describe_node_types'
	},
	{ line: 'Motion and interaction are flow nodes (create_flow_nodes).', on: ['create_flow_nodes'], when: '!describe_node_types' },
	{
		line: 'Check an edit by its answer\'s `changed` (short; `verbose: true` on the edit adds boxes, sizes and counts): take a screenshot when the look matters, not after every change.',
		on: ['screenshot']
	},
	{ line: 'When asked what you can do here, call what_can_you_do and say its "say" line.', on: ['what_can_you_do'] }
];
