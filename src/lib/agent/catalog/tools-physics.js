// 2.0 D0, the one tool catalog: standalone tools (physics).
// Plain data. This folder loads in plain Node and imports nothing from the app (tests/unit/toolCatalog.test.js).
// The text and fields here ARE the tool: the app list, tools/agent/catalog.json and the Worker list are made from it.
export default [
	{
		name: 'set_physics',
		title: 'Set physics',
		marks: { destructive: true },
		brief: 'Set physics body params on objects (batch). NOTE: objects made with create_objects are STATIC unless created with physics "dynamic" or a mass: use this to make existing objects dynamic, to TUNE bodies, or to pin scenery (mode "static"). mode "auto" reverts to scenery defaults. FLOATING: a dynamic body floats in any water; how deep it sits comes from its float setting ("auto", "cork", "wood", "stone", "sink" … or density in kg/m³), not its mass, and any float field answers where it rests (water {under, draft, sinks}, restingBottomY).',
		description: 'Set physics body params on objects (batch). NOTE: objects made with create_objects are STATIC unless created with physics "dynamic" or a mass — use this to make existing objects dynamic, to TUNE bodies, or to pin scenery (mode "static"). mode "auto" reverts to scenery defaults. FLOATING: a dynamic body floats in any water (effects water, or an object made water). How deep it sits comes from its float setting, not its mass: float "auto" = half under, "foam" / "cork" ride high, "wood" / "ice" sit low, "rubber" / "stone" / "metal" / "sink" sink; or density in kg/m³ (water is 1000: below floats, above sinks); float "mass" makes it mass ÷ its volume, so a heavier object of the same size sits lower and past 1000 kg per m³ sinks. buoyancy scales the lift, waterDrag how fast the water slows it. Any float field answers water {density, under (share below the surface), draft (metres under), height, sinks} and, when water is under it, surface and restingBottomY (where its bottom rests): put a floating thing at that height so it does not drop in. A cube between ~0.2 and ~0.8 of the density of water tips onto an edge, as a real one does (upright: false, with a note). probe reads the water surface and depth at any point.',
		when: 'physics',
		standalone: true,
		parameters: {
			type: 'object',
			properties: {
				updates: {
					type: 'array',
					items: {
						type: 'object',
						properties: {
							uuid: { type: 'string' },
							mode: { type: 'string', enum: ['auto', 'static', 'dynamic'] },
							mass: { type: 'number', description: 'kg; implies mode dynamic' },
							restitution: { type: 'number', description: 'bounciness 0..1' },
							friction: { type: 'number', description: '0..2' },
							collider: {
								type: 'string',
								enum: ['box', 'sphere', 'capsule', 'cylinder', 'hull', 'trimesh', 'compound'],
								description: 'trimesh = the exact mesh, for static scenery (tunnels, pools, arches); a dynamic body gets its hull. compound = a group, every part its own shape (a new group\'s default; box = one box around the whole group)'
							},
							sensor: {
								type: 'boolean',
								description: 'true = a trigger volume: no collision response, fires On Enter/On Exit nodes — for bodies AND for the player walking in (on every peer; set the node\'s who: player to react only to players)'
							},
							group: { type: 'string', enum: ['default', 'a', 'b', 'c', 'd', 'water'], description: 'collision group; water = a pass-through trigger volume' },
							collidesWith: {
								type: 'array',
								items: { type: 'string', enum: ['default', 'a', 'b', 'c', 'd', 'water', 'player'] },
								description: 'groups this object collides with (omit = all); leave out player for a ghost wall the player walks through'
							},
							gravityScale: {
								type: 'number',
								description: 'dynamic bodies: how strongly gravity pulls this one, -5..5 (1 normal, 0 floats in place, below 0 rises — a balloon, a jump pad feel)'
							},
							linearDamping: { type: 'number', description: 'dynamic bodies: air drag on movement 0..5 (a feather, a parachute); omit = the scene\'s value' },
							angularDamping: { type: 'number', description: 'dynamic bodies: drag on spinning 0..5; omit = the scene\'s value' },
							float: {
								type: 'string',
								enum: ['auto', 'foam', 'cork', 'wood', 'ice', 'rubber', 'stone', 'metal', 'sink', 'mass', 'off'],
								description: 'how it sits in water (makes it dynamic): auto = half under; foam / cork ride high; wood / ice low; rubber, stone, metal, sink go down; mass = mass ÷ volume decides; off = ignores water'
							},
							density: { type: 'number', description: 'kg/m³ for floating, 10-20000 (water 1000: below floats, above sinks); instead of float' },
							buoyancy: { type: 'number', description: 'lift factor 0-10 (1 = as the density says; 2 = rides higher)' },
							waterDrag: { type: 'number', description: 'how hard the water slows it, factor 0-10 (1 = the water\'s own; 0.3 = drifts, 3 = holds still)' }
						},
						required: ['uuid']
					}
				}
			},
			required: ['updates']
		}
	},
	{
		name: 'create_joints',
		title: 'Add physics joints',
		marks: { destructive: false },
		brief: 'Attach object pairs with physics joints: "fixed" welds them rigidly, "revolute" hinges around an axis (optional motor spins it), "ball" lets b swing freely about one point, "slider" lets b move only along a\'s axis (limits in metres), "spring" pulls the two toward rest metres apart, "rope" lets them get no further than length metres apart. Move parts to their final pose WORLD-ALIGNED (no rotation) before jointing. Pass anchor [x,y,z] (world) for the real pivot, e.g. a door\'s edge (default: b\'s origin). Jointed bodies that touch (a door in its frame) also need contacts:false.',
		description: 'Attach object pairs with physics joints: "fixed" welds them rigidly, "revolute" hinges around an axis (optional motor spins it), "ball" lets b swing and twist freely about one point (a ragdoll shoulder, a wrecking ball on a rod), "slider" lets b move only along a\'s axis (a piston, a drawer, an elevator; limits in metres), "spring" pulls the two toward rest metres apart (a bouncy seat, a car suspension), "rope" lets them get no further than length metres apart and never pushes (a hanging lamp, a rope bridge plank). Move parts to their final pose WORLD-ALIGNED (no rotation) before jointing. Without anchor a hinge sits at b\'s origin (its centre) and a weld midway: pass anchor [x,y,z] (world) for the real pivot, e.g. the top of a pendulum rod or a door\'s edge. Jointed bodies that touch (a door in its frame, a wheel in its arch) also need contacts:false, or the solver pushes them apart.',
		when: 'physics',
		standalone: true,
		parameters: {
			type: 'object',
			properties: {
				joints: {
					type: 'array',
					items: {
						type: 'object',
						properties: {
							kind: { type: 'string', enum: ['fixed', 'revolute', 'ball', 'slider', 'spring', 'rope'] },
							a: { type: 'string', description: 'uuid of the base object' },
							b: { type: 'string', description: 'uuid of the attached object (hinge, ball and slider anchor at its origin)' },
							axis: { type: 'string', enum: ['x', 'y', 'z'], description: 'hinge or slider axis, a\'s local axis (revolute and slider only, default y)' },
							anchor: {
								type: 'array',
								items: { type: 'number' },
								description: 'world [x,y,z] of the pivot/weld point (default: b\'s origin for a hinge, midway for a weld)'
							},
							contacts: { type: 'boolean', description: 'false = the two bodies stop colliding with each other (default true)' },
							limits: {
								type: 'array',
								items: { type: 'number' },
								description: 'revolute: [min, max] radians the hinge may turn; slider: [min, max] metres b may move along the axis'
							},
							anchors: {
								type: 'array',
								items: { type: 'array', items: { type: 'number' } },
								description: 'spring and rope only: [[x,y,z] on a, [x,y,z] on b] world points the spring or rope ties (default: the two origins)'
							},
							rest: { type: 'number', description: 'spring only: rest length in metres (default: the current distance)' },
							stiffness: { type: 'number', description: 'spring only: how hard it pulls (default 50; 10 soft, 500 stiff)' },
							damping: { type: 'number', description: 'spring only: how fast the bounce dies (default 2)' },
							length: { type: 'number', description: 'rope only: maximum distance in metres (default: the current distance)' },
							motor: { type: 'object', description: 'revolute only: {vel: rad/s, maxForce}', properties: { vel: { type: 'number' }, maxForce: { type: 'number' } } }
						},
						required: ['kind', 'a', 'b']
					}
				}
			},
			required: ['joints']
		}
	},
	{
		name: 'control_simulation',
		title: 'Run or stop the simulation',
		marks: { destructive: true },
		description: 'Start, stop, pause, resume or reset the physics simulation. After building a physics assembly, start the simulation so the user sees it move. Flow motion (Spin, Orbit, a path) runs WITHOUT the simulation: do not start it just to see a flow move. Starting turns objects with dynamic physics into falling bodies (and, when none has physics, the selected object, for that run): the answer names each, and any whose flow motion physics overrides while it runs.',
		when: 'physics',
		standalone: true,
		parameters: { type: 'object', properties: { action: { type: 'string', enum: ['start', 'stop', 'pause', 'resume', 'reset'] } }, required: ['action'] }
	}
];
