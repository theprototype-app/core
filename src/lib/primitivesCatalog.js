// Catalog of creatable objects, grouped for the viewport Add menu (and the VR
// add-menu). `command` goes through sceneCommand -> createGeometry/createLight
// and replicates to peers. Phase 77: the full three.js primitive + light set.

/** @type {{ group: string, items: { label: string, command: string }[] }[]} */
export const primitivesCatalog = [
	{
		group: 'Mesh',
		items: [
			{ label: 'Cube', command: '/create Box 2 2 2' },
			{ label: 'Sphere', command: '/create Sphere 1' },
			{ label: 'Cylinder', command: '/create Cylinder 1 1 2' },
			{ label: 'Cone', command: '/create Cone 1 2' },
			{ label: 'Capsule', command: '/create Capsule 0.5 1' },
			{ label: 'Torus', command: '/create Torus 1 0.4' },
			{ label: 'Torus Knot', command: '/create TorusKnot 1 0.3' },
			{ label: 'Ring', command: '/create Ring 0.5 1' },
			{ label: 'Circle', command: '/create Circle 1' },
			{ label: 'Plane', command: '/create Plane 4 4' },
			{ label: 'Dodecahedron', command: '/create Dodecahedron 1' },
			{ label: 'Icosahedron', command: '/create Icosahedron 1' },
			{ label: 'Octahedron', command: '/create Octahedron 1' },
			{ label: 'Tetrahedron', command: '/create Tetrahedron 1' },
			{ label: 'Lathe', command: '/create Lathe' },
			{ label: 'Tube', command: '/create Tube' }
		]
	},
	{
		group: 'Building blocks',
		items: [
			{ label: 'Wedge', command: '/create Wedge 2 1 2' },
			{ label: 'Stairs', command: '/create Stairs 2 1.5 2 6' },
			{ label: 'Arch', command: '/create Arch 2 2 0.5' },
			{ label: 'Corner', command: '/create Corner 2 2 0.25' }
		]
	},
	{
		// 37 R3: parametric architecture — every number is editable in the Inspector afterwards
		// (arch/archGeometry.js documents the /create argument codes)
		group: 'Architecture',
		items: [
			{ label: 'Wall', command: '/create Wall 4 2.8 0.2 0' },
			{ label: 'Wall with door', command: '/create Wall 4 2.8 0.2 1' },
			{ label: 'Wall with windows', command: '/create Wall 4 2.8 0.2 2' },
			{ label: 'Wall with door and windows', command: '/create Wall 6 2.8 0.2 3' },
			{ label: 'Door', command: '/create Door 1 2.1 0' },
			{ label: 'Double door', command: '/create Door 2 2.1 1' },
			{ label: 'Window', command: '/create Window 1.2 1.2 0.9 0' },
			{ label: 'Casement window', command: '/create Window 1.2 1.2 0.9 1' },
			{ label: 'Stairs (straight)', command: '/create Staircase 0 1 14 0.18' },
			{ label: 'Stairs (L)', command: '/create Staircase 1 1 14 0.18' },
			{ label: 'Stairs (U)', command: '/create Staircase 2 1 15 0.18' },
			{ label: 'Stairs (spiral)', command: '/create Staircase 3 1 16 0.18' }
		]
	},
	{
		// gaps-kits: prop kits (arch/propGeometry.js documents the /create argument codes); one mesh each,
		// every choice (hat, shape, liquid, colour) editable in the Inspector afterwards
		group: 'Props',
		items: [
			{ label: 'Room', command: '/create Room 5 4 2.8 1' },
			{ label: 'Mannequin', command: '/create Mannequin 1.75 0' },
			{ label: 'Character with hat', command: '/create Mannequin 1.75 1' },
			{ label: 'Beaker', command: '/create LabGlass 0 0.15' },
			{ label: 'Round flask', command: '/create LabGlass 1 0.2' },
			{ label: 'Test tube', command: '/create LabGlass 2 0.15' },
			{ label: 'Measuring cylinder', command: '/create LabGlass 3 0.25' },
			{ label: 'Test tube rack', command: '/create LabGlass 4 0.15' },
			{ label: 'Bunsen burner', command: '/create LabGlass 5 0.18' },
			{ label: 'Cyclorama', command: '/create Cyclorama 8 6 4 1.5' },
			{ label: 'Neon tube', command: '/create NeonTube 0 1.5' },
			{ label: 'Neon ring', command: '/create NeonTube 2 3 1' }
		]
	},
	{
		group: 'Ground',
		items: [{ label: 'Terrain', command: '/create Terrain 24 48' }]
	},
	{
		// 64-text: the ONE text object — flat, solid (extruded), or following a curve (its own, or
		// a spline / flow path it is linked to)
		group: 'Text',
		items: [
			{ label: '3D text', command: '/create Text' },
			{ label: 'Solid 3D text', command: '/create Text solid' },
			{ label: 'Text on a path', command: '/create Text path' }
		]
	},
	{
		// 78 F4: the Path object — a line guards walk (Path patrol), cameras ride and 61's Patrol reads
		group: 'Path',
		items: [{ label: 'Path', command: '/create Path' }]
	},
	{
		// 36-sim U2b: a glass tank of particle fluid (local per peer; settings replicate)
		group: 'Simulation',
		items: [{ label: 'Fluid tank', command: '/create FluidTank 1.2 0.8 0.8' }]
	},
	{
		// softbody/softPresets.js: each peer moves its own; the settings replicate
		group: 'Cloth and rope',
		items: [
			{ label: 'Flag', command: '/create Cloth flag' },
			{ label: 'Curtain', command: '/create Cloth curtain' },
			{ label: 'Awning', command: '/create Cloth awning' },
			{ label: 'Cape', command: '/create Cloth cape' },
			{ label: 'Tablecloth', command: '/create Cloth tablecloth' },
			{ label: 'Sail', command: '/create Cloth sail' },
			{ label: 'Banner', command: '/create Cloth banner' },
			{ label: 'Rope', command: '/create Rope rope' },
			{ label: 'Hanging rope', command: '/create Rope hanging' },
			{ label: 'Chain', command: '/create Rope chain' },
			{ label: 'Cable', command: '/create Rope cable' }
		]
	},
	{
		// breaking/breakPresets.js: things that break while the game runs
		group: 'Breakable',
		items: [
			{ label: 'Glass pane', command: '/create Breakable pane' },
			{ label: 'Brick wall', command: '/create Breakable brick' },
			{ label: 'Stone pillar', command: '/create Breakable stone' },
			{ label: 'Wooden gate', command: '/create Breakable gate' },
			{ label: 'Crate', command: '/create Breakable crate' },
			{ label: 'Vase', command: '/create Breakable vase' }
		]
	},
	{
		// 64-2d: a sprite (image / sprite sheet on a plane — sprite2d/spriteCore.js); 2D layers are
		// groups made one in the Inspector, and the 2D scene template sets both up
		group: '2D',
		items: [{ label: 'Sprite', command: '/create Sprite' }]
	},
	{
		// 16-P5: camera OBJECTS are marker meshes carrying userData.camera, so they
		// create / replicate / undo through the same /create path as any primitive
		group: 'Camera',
		items: [
			{ label: 'Perspective', command: '/create Camera' },
			{ label: 'Orthographic', command: '/create CameraOrtho' }
		]
	},
	{
		// section-cut: a clipping plane through the scene (the marker carries userData.sectionCut)
		group: 'Section cut',
		items: [{ label: 'Section cut', command: '/create SectionCut' }]
	},
	{
		group: 'Light',
		items: [
			{ label: 'Ambient', command: '/light ambient' },
			{ label: 'Directional', command: '/light directional' },
			{ label: 'Hemisphere', command: '/light hemisphere' },
			{ label: 'Point', command: '/light point' },
			{ label: 'Spot', command: '/light spot' },
			{ label: 'Rect Area', command: '/light rectarea' }
		]
	}
];
