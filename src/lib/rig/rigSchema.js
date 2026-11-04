// 96 B1 (PROTOTYPE): the create_bones schema, a leaf so the tool registry can list it without
// loading three or the rig code (rigTool.js loads on the first call).

export const RIG_AI_TOOLS = [
	{
		type: 'function',
		function: {
			name: 'create_bones',
			description:
				'Give an object you built (one mesh, or a group of part meshes) a skeleton so it can bend: list bones as {name, parent, head: [x, y, z]} in the object\'s OWN space (rest rotations are identity, +y up), or use chains for a tail / neck / leg: {name, parent, from, to, count} or {name, parent, points}. Skin weights are automatic (distance to each bone, soft at the joints, 4 per vertex); a part made of separate meshes follows only the bones that run through it unless parts pins it. The object keeps its uuid; one undo step. Afterwards animate the bones by name with animate_parts, or move them per frame from a Script node with api.bone(name) / api.ik.',
			parameters: {
				type: 'object',
				properties: {
					object: { type: 'string', description: 'uuid or exact name' },
					bones: {
						type: 'array',
						maxItems: 64,
						items: {
							type: 'object',
							properties: {
								name: { type: 'string', description: 'letters, digits, _' },
								parent: { type: 'string' },
								head: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
								tail: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 }
							},
							required: ['name', 'head']
						}
					},
					chains: {
						type: 'array',
						items: {
							type: 'object',
							properties: {
								name: { type: 'string', description: 'bones are name1..nameN' },
								parent: { type: 'string' },
								from: { type: 'array', items: { type: 'number' } },
								to: { type: 'array', items: { type: 'number' } },
								count: { type: 'integer', minimum: 1, maximum: 16 },
								points: { type: 'array', items: { type: 'array', items: { type: 'number' } } }
							},
							required: ['name']
						}
					},
					space: { type: 'string', enum: ['local', 'world'], description: 'heads / tails / chain points in the object\'s own space (default) or the scene\'s' },
					blend: { type: 'number', description: 'joint softness, 0.02-2 × the bone length (default 0.2)' },
					parts: { type: 'object', description: 'mesh name -> [bone names] it may follow' }
				},
				required: ['object']
			}
		}
	}
,
	{
		type: 'function',
		function: {
			name: 'measure_motion',
			description:
				'Watch a rigged object for a few seconds and grade its walk: for each foot bone (default: every bone tip) the steps, the share of time on the ground, and how far it SLID while planted (metres; a good walk is near 0), plus slidePerMetre (slide per metre walked per foot), the distance walked and the fps. Read-only. Use it after writing a walk script, fix the stride or the foot targets, measure again.',
			parameters: {
				type: 'object',
				properties: {
					object: { type: 'string', description: 'uuid or exact name' },
					bones: { type: 'array', items: { type: 'string' }, description: 'the foot bones (default: every bone with no child bone)' },
					seconds: { type: 'number', description: '0.5-30, default 4' },
					contact: { type: 'number', description: 'a foot this close to the ground (m) counts as planted, default 0.03' }
				},
				required: ['object']
			}
		}
	}
];
