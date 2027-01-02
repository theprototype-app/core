// 1.61: the 3D text starter — solid bevelled letters on a sign and a flat serif title above it
module.exports = {
	kind: 'template',
	seed: false,
	slug: 'text-sign',
	title: 'Text sign',
	description:
		'A shop sign with solid bevelled letters and a flat title above it: click a text to change its words, font, depth and bevel in the Inspector, or ask Claude for a sign of your own.',
	author: 'theprototype',
	license: 'CC0-1.0',
	tags: ['text', 'sign', 'starter', '3d text'],
	objects: [],
	view: { pos: [2.6, 2.3, 7.8], target: [0, 1.5, 0] },
	agentSteps: [
		async (tool) => {
			const made = await tool('create_objects', {
				objects: [
					{ kind: 'primitive', primitive: 'Box', name: 'Sign board', params: [2, 2, 2], scale: [3.4, 1.1, 0.12], position: [0, 1.4, -0.12], color: '#2b3a55' },
					{ kind: 'primitive', primitive: 'Box', name: 'Post', params: [2, 2, 2], scale: [0.12, 0.9, 0.12], position: [0, 0.9, -0.37], color: '#6b4a2f' }
				]
			});
			const uuids = made.created.map((o) => o.uuid ?? o);
			await tool('set_material', { objects: uuids, roughness: 0.85, metalness: 0 });
			await tool('set_physics', { updates: uuids.map((uuid) => ({ uuid, mode: 'static', mass: 1 })) });
			await tool('create_text', { name: 'Sign', text: 'OPEN', font: 'rounded', size: 0.6, color: '#ffb000', sideColor: '#a05a00', solid: true, depth: 0.12, bevel: { size: 0.015, thickness: 0.015, segments: 2 }, emissive: 0.4, roughness: 0.5, position: [0, 1.4, 0] });
			await tool('create_text', { name: 'Title', text: 'Welcome to the workshop', font: 'serif', size: 0.3, color: '#ffffff', position: [0, 2.4, 0.02] });
		}
	]
};
