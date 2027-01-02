// 1.63: the pro-look starter — four things on a floor under the Product shot look (bake light, photo)
module.exports = {
	kind: 'template',
	seed: false,
	slug: 'product-shot',
	title: 'Product shot',
	description:
		'A pedestal with a glossy knot, a glass ball and a gold cube under the Product shot look: press Bake light for soft shadows, then Photo… for a path-traced still, or try the Cinematic and Stylised presets.',
	author: 'theprototype',
	license: 'CC0-1.0',
	tags: ['pro look', 'bake', 'photo', 'starter', 'lighting'],
	objects: [],
	env: { preset: 'product', exposure: 1 },
	post: {
		enabled: true,
		effects: [
			{ id: 'fxmw6unw0h0', kind: 'ao', enabled: true, params: { aoRadius: 0.8, intensity: 2, distanceFalloff: 1, quality: 'high', halfRes: 'auto' } },
			{ id: 'fxmw6unw0h1', kind: 'antialias', enabled: true, params: { method: 'traa', quality: 'HIGH', inPlay: 'auto', blend: 0.08 } },
			{ id: 'fxmw6unw0h2', kind: 'bloom', enabled: true, params: { intensity: 0.25, luminanceThreshold: 0.92, luminanceSmoothing: 0.03, radius: 0.6 } },
			{ id: 'fxmw6unw0h3', kind: 'tonemapping', enabled: true, params: { mode: 'NEUTRAL', whitePoint: 4, middleGrey: 0.6 } },
			{ id: 'fxmw6unw0h4', kind: 'vignette', enabled: true, params: { offset: 0.35, darkness: 0.3, technique: 'DEFAULT' } }
		]
	},
	view: { pos: [2.6, 2.3, 4.4], target: [0, 0.95, 0] },
	agentSteps: [
		async (tool) => {
			const made = await tool('create_objects', {
				objects: [
					{ kind: 'primitive', primitive: 'Cylinder', name: 'Pedestal', params: [1.3, 1.4, 0.5, 32], position: [0, 0.25, 0], color: '#e8e4de' },
					{ kind: 'primitive', primitive: 'TorusKnot', name: 'Product', params: [0.42, 0.14, 64, 8, 2, 3], position: [0, 1.25, 0], rotation: [0.35, 0.6, 0], color: '#c1272d' },
					{ kind: 'primitive', primitive: 'Sphere', name: 'Glass ball', params: [0.28, 32, 16], position: [0.95, 0.78, 0.55], color: '#ffffff' },
					{ kind: 'primitive', primitive: 'Box', name: 'Gold cube', params: [0.42, 0.42, 0.42], position: [-0.9, 0.71, 0.45], rotation: [0, 0.5, 0], color: '#e3b448' },
					{ kind: 'primitive', primitive: 'Box', name: 'Floor', params: [14, 0.1, 14], position: [0, -0.05, 0], color: '#3a3d42' }
				]
			});
			const [pedestal, product, ball, cube, floor] = made.created.map((o) => o.uuid ?? o);
			await tool('set_material', { objects: [pedestal], roughness: 0.6, metalness: 0 });
			await tool('set_material', { objects: [product], type: 'MeshPhysicalMaterial', roughness: 0.25, metalness: 0.1, params: { clearcoat: 1, clearcoatRoughness: 0.05 } });
			await tool('set_material', { objects: [ball], type: 'MeshPhysicalMaterial', roughness: 0.02, metalness: 0, params: { transmission: 1, thickness: 0.5 } });
			await tool('set_material', { objects: [cube], roughness: 0.28, metalness: 0.8 });
			await tool('set_material', { objects: [floor], roughness: 0.9, metalness: 0 });
			await tool('set_physics', { updates: [pedestal, product, ball, cube, floor].map((uuid) => ({ uuid, mode: 'static', mass: 1 })) });
		}
	]
};
