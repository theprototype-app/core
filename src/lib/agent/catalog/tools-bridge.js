// 2.0 D0, the one tool catalog: the tools the agent package adds itself; their text still lives there (`defined`), their marks here.
// Plain data. This folder loads in plain Node and imports nothing from the app (tests/unit/toolCatalog.test.js).
// The text and fields here ARE the tool: the app list, tools/agent/catalog.json and the Worker list are made from it.
export default [
	{ name: 'leave', defined: 'tools/agent/src/mcpTools.js', audience: 'agent page' },
	{ name: 'connect', defined: 'tools/agent/src/mcpTools.js', audience: 'local' },
	{ name: 'assistant_task', defined: 'tools/agent/src/mcpTools.js', permission: 'ask once' },
	{
		name: 'screenshot',
		defined: 'tools/agent/src/mcpTools.js',
		permission: { default: 'free', cases: { 'a reference image in the picture: its holder, once per image': 'ask once' } }
	},
	{ name: 'join_session', defined: 'tools/agent/src/mcpTools.js', permission: 'prepare only' }
];
