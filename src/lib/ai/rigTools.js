// Roadmap 107 part 2 K1 (lane 107b-rig) — `rig`: RIG MOTION BY TOOL. The constraints 102 M7 shipped (look at, copy /
// parent, limit rotation, two-bone IK, chain IK; 16 per object; Inspector ▸ Constraints) set, read and removed by a
// tool, on a bone of a rigged model AND on a plain child part, so machinery works: a piston that stays aimed at its
// rod end, a joint that turns only between two angles, a part that stays while others move, a leg that reaches a point.
//
//   rig {action: "list", object?}                          the stack of one object (and its parts), or every one
//   rig {action: "set", constraints: [{object, part?, kind | id, target?, …}]}   add or change; ONE undo step
//   rig {action: "remove", object, ids? | part? | all?}    take constraints off
//
// No new wire message, no new history kind: every write is rig/constraintEdit.js `setConstraintsFor` (the Inspector's
// own path: one `objectParameters` 'constraints' message, a `props` undo entry; the call's batch makes the call one
// step). Every peer solves the stack itself each frame from the replicated record. This file is the BOOT-LIGHT half
// (names, schema, help text); the work is rigToolsRun.js, imported on the first call (the solver stays a lazy chunk).

export const RIG_TOOL_NAMES = ['rig'];

/** the kinds as the tool says them → the stored kind (constraintCore CONSTRAINT_KINDS); `parent` = copy + offset */
export const RIG_KINDS = Object.freeze(['look_at', 'copy', 'parent', 'limit', 'two_bone_ik', 'ik_chain', 'walk', 'servo', 'stroke', 'damped_follow', 'spring_chain']); // 65 walk; 65-servo: + servo, stroke; 96 R6: + damped_follow, spring_chain
export const RIG_MAX_PER_CALL = 16;
const AXES = ['+x', '-x', '+y', '-y', '+z', '-z'];

/** the two worked builds the row asks for (help text; the e2e `agent-rig` replays both) */
export const RIG_RECIPES = Object.freeze({
	hydraulic_arm:
		'HYDRAULIC ARM (a piston between a base and an arm): 1. create_objects Base (a box) and Arm (a long box); create_pivot {objects: [Arm], at: the shoulder point, name: "Shoulder"} so the arm turns about the shoulder. ' +
		'2. Barrel = a Cylinder standing on its mount point on the Base; create_pivot {objects: [Barrel], at: its bottom end, name: "Barrel mount"}. Rod = a thinner Cylinder hanging from its mount point on the Arm; create_pivot {objects: [Rod], at: its top end, name: "Rod mount"}; nest Rod mount in Shoulder (update_objects parentUuid) so it rides the arm. ' +
		'3. rig set [{object: "Barrel mount", kind: "look_at", target: "Rod mount", aim: "+y"}, {object: "Rod mount", kind: "look_at", target: "Barrel mount", aim: "-y"}, {object: "Shoulder", kind: "limit", z: [0, 60]}]. ' +
		'4. Turn Shoulder (update_objects rotation, a flow node, animate_parts): the barrel and the rod stay on one line and slide in each other, and the arm stops at 0 and 60 degrees.',
	leg_reaches_point:
		'LEG REACHES A POINT (two-bone IK on plain parts): 1. create_objects Thigh, Shin (Cylinders) and Foot (a box) hanging in a line under the Body. ' +
		'2. Build the joints from the foot up, each a pivot group: create_pivot {objects: [Foot], at: the ankle, name: "Ankle"}; create_pivot {objects: [Shin, Ankle], at: the knee, name: "Knee"}; create_pivot {objects: [Thigh, Knee], at: the hip, name: "Hip"}; nest Hip in Body (update_objects parentUuid). ' +
		'3. create_objects a small "Foot target" where the foot should go and a "Knee pole" in front of the knee. ' +
		'4. rig set [{object: "Ankle", kind: "two_bone_ik", target: "Foot target", pole: "Knee pole"}]: Hip and Knee bend so the ankle reaches the target, the knee toward the pole; move the target and the leg follows; the answer says "out of reach by 0.2 m" when it cannot. ' +
		'A rigged character: object = the character, part = its foot bone (rig list {object} names the bones), the same call.',
	bug_that_crawls:
		'BUG THAT CRAWLS (65 walk on legs): 1. Body = an empty group (create_objects); Hull = a group inside it holding the shell meshes. Each leg = pivot groups hanging from the Hull, built from the hip down: Coxa (at the hip) > Femur (at the knee) > Tibia (at the ankle) > Foot (at the toe, touching the ground), a thin box inside each for the segment; name every Foot uniquely ("Foot L1", "Foot R1" …), legs in pairs left (-x) and right (+x), the head toward +z. ' +
		'2. rig set [{object: "Body", kind: "walk"}]: it finds the legs in the rest pose (2, 4, 6 or 8; bones of a rigged model too), adds a two_bone_ik per foot (knees bend up and out) and the walk; the answer lists the legs and the stride. stride / step_height (metres), step_time (seconds: short = a skitter, long = a stalk), follow (0-1, how much the hull tilts on its feet), mode ("distance", or "clock" = the same feet on every computer, for a game where a foot\'s contact matters). ' +
		'3. Move the Body: a path (create_flow_nodes followpath, "make this spider walk along the path"), wander, possess, physics. The walk follows whatever moves it and lays the feet on the ground, slopes, steps and moving platforms; the body\'s speed and its height are its mover\'s (a body under a surface stays under it). A Walk on Legs flow node switches it on / off and sets its pace and stepping while it runs. ' +
		'Again after changing the legs: rig set [{object: "Body", kind: "walk"}] finds them again; change only the feel with {id, stride, …}.',
	// 65-servo
	excavator_arm:
		'EXCAVATOR ARM (two servo joints, two pistons that stop): 1. Build the hydraulic arm twice over, as pivot groups: "Boom joint" at the boom\'s foot on the Base holding the Boom; "Stick joint" at the boom\'s tip, nested in Boom joint, holding the Stick. ' +
		'Piston 1: "Barrel mount 1" on the Base, "Rod mount 1" nested in Boom joint; piston 2: "Barrel mount 2" nested in Boom joint, "Rod mount 2" nested in Stick joint; each mount holds its Barrel or Rod cylinder. ' +
		'2. rig set [{object: "Boom joint", kind: "servo", axis: "z", to: 0, speed: 20}, {object: "Boom joint", kind: "stroke", target: "Barrel mount 1", end: "Rod mount 1", range: [0.6, 1.1]}, {object: "Stick joint", kind: "servo", axis: "z", to: 0, speed: 30}, {object: "Stick joint", kind: "stroke", target: "Barrel mount 2", end: "Rod mount 2", range: [0.5, 0.9]}, then each piston\'s look_at pair as in the hydraulic arm]. ' +
		'Pick range from the piston lengths rig list reports ("piston 0.82 m"): the rest pose must sit inside it. ' +
		'3. Move it: rig set [{id, to: 35}] (every peer plays the same move from the shared clock), or a Set Joint Target node (On Key Press into its trigger, or a HUD slider through HUD Input into its target); Joint Reached Target fires when a move ends. Past the stroke the joint stops: "holding at the stop".'
});

const RANGE = { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2, description: 'limit: [min, max] degrees' };
const AXIS = { type: 'string', enum: AXES };

export const RIG_AI_TOOLS = [
	{
		type: 'function',
		function: {
			name: 'rig',
			description:
				'Rig motion: constraints that hold parts in relation to each other every frame, on every peer (Inspector ▸ Constraints, saved with the scene). They pose a whole object, a child part of a built object, or a bone of a rigged model: object = the object (uuid or exact name), part = a bone or named part inside it (rig list {object} names them). ' +
				'Kinds: walk (the object walks on its legs: found in its rest pose, each foot gets a two_bone_ik, the feet step on the ground as whatever moves the object carries it; no target; recipe bug_that_crawls), look_at (an axis aims at the target: a piston at its rod end, a head at a ball), copy (copy the target\'s world position / rotation / scale per channel), parent (follow the target keeping today\'s offset: a part that stays with something that is not its parent), limit (clamp local rotation per axis: a joint that turns only between two angles; x / y / z: [min, max] degrees), two_bone_ik (the part is the TIP: its parent and grandparent bend so it reaches the target; pole = where the middle joint points), ik_chain (the tip and `joints` parents above it reach the target: a tail, a crane), damped_follow (like parent, but it trails the target by `damp` seconds (0.01-5): ears that flop after a turning head, a pet behind its owner; rotation by default, position: true to trail the place too), spring_chain (no target: the part is the TIP, it and `joints` parents above it (0-15; ik_chain 2-16) swing on springs from how the object moves: a tail, a ponytail, an antenna; stiffness 1-2000 (default 120), damping 0-2 (default 0.15, higher settles sooner), gravity 0-5 (sag, default 0.3), max_offset 0-5 m). ' +
				'A creature: head look_at a ball (part head, aim the axis the face points along), ears damped_follow the head (part earL1, target the creature, target_part head), tail spring_chain (part = the last tail bone, joints = the tail bones above it). ' +
				'target / pole = an object (uuid or exact name), target_part / pole_part = a bone or part inside it. look_at aim / up = the part\'s axes (+x … -z). copy position / rotation / scale = which channels. weight 0-1 = how much it applies, mute = off but kept; also iterations (ik_chain solver passes, default 12) and name (a label shown in the Inspector). ' +
				'A stack runs top to bottom (a limit after an IK clamps what the IK did); at most 16 per object. ' +
				'Constraints turn a node about its OWN origin, not a set_pivot point: make each joint a pivot group (create_pivot) at the joint, as the recipes do; a part inside an object stretched unevenly (scale [1, 0.2, 1]) turns skewed, so keep joints in groups that are not stretched. ' +
				'set: each entry adds one (kind) or changes one (id; kind cannot change); all entries or none, ONE undo step; the answer gives each id and its status this frame ("on target", "out of reach by 0.12 m"). remove: ids, every constraint moving a part, or all: true. list: one object (with its parts and bones) or every constrained object. ' +
				'A part inside a rigged model is stored on the model by its bone name (its inner ids are each peer\'s own). While a simulation runs, a dynamic body is left to physics. ' +
				'servo (a joint that moves to an angle: the part turns about its own axis x / y / z to `to` degrees from the pose it was built in, at `speed` degrees a second with `ease`; mode "length" slides it `to` metres along the axis instead; range = the [min, max] it may be sent to. A new `to` starts a move that every peer plays from the shared clock; nothing else is sent) and ' +
				'stroke (a piston\'s stroke stop, set on the JOINT that drives the piston: target = the barrel end, end = the rod end, range = [shortest, longest] metres; where the pose would push the piston out of it, the joint stops, and the answer says "holding at the stop"; put it after the joint\'s servo and before the piston\'s look_at pair). ' +
				'Worked builds: ' +
				RIG_RECIPES.hydraulic_arm +
				' ' +
				RIG_RECIPES.leg_reaches_point +
				' ' +
				RIG_RECIPES.bug_that_crawls +
				' ' +
				RIG_RECIPES.excavator_arm,
			parameters: {
				type: 'object',
				properties: {
					action: { type: 'string', enum: ['list', 'set', 'remove'] },
					object: { type: 'string', description: 'list / remove: uuid or exact name' },
					part: { type: 'string' },
					ids: { type: 'array', items: { type: 'string' } },
					all: { type: 'boolean' },
					constraints: {
						type: 'array',
						maxItems: RIG_MAX_PER_CALL,
						items: {
							type: 'object',
							properties: {
								object: { type: 'string', description: 'what moves: uuid or exact name' },
								part: { type: 'string', description: 'a bone or named part inside it (the IK tip)' },
								id: { type: 'string' },
								kind: { type: 'string', enum: RIG_KINDS },
								target: { type: 'string', description: 'uuid or exact name' },
								target_part: { type: 'string' },
								aim: { ...AXIS, description: 'look_at: axis that points (default +z; a Cylinder is y)' },
								up: AXIS,
								position: { type: 'boolean', description: 'copy channels (default position + rotation)' },
								rotation: { type: 'boolean' },
								scale: { type: 'boolean' },
								x: RANGE,
								y: RANGE,
								z: RANGE,
								pole: { type: 'string', description: 'two_bone_ik: an object (uuid or name) the knee / elbow points at' },
								pole_part: { type: 'string' },
								tip_rotation: { type: 'boolean' },
								joints: { type: 'integer', minimum: 0, maximum: 16, description: 'ik_chain: how many parents bend (2-16); spring_chain: the bones above part' },
								stride: { type: 'number' },
								step_height: { type: 'number' },
								step_time: { type: 'number', description: 'walk: seconds a step takes' },
								follow: { type: 'number', minimum: 0, maximum: 1 },
								ik: { type: 'string', enum: ['auto', 'two_bone', 'chain'] },
								to: { type: 'number', description: 'servo: target degrees (length: m)' },
								speed: { type: 'number' },
								axis: { type: 'string', enum: ['x', 'y', 'z'] },
								ease: { type: 'string', enum: ['smooth', 'linear', 'ease in', 'ease out'] },
								end: { type: 'string', description: 'stroke: the rod end' },
								range: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2, description: 'servo [min, max]; stroke [shortest, longest] m' },
								mode: { type: 'string', enum: ['distance', 'clock', 'angle', 'length'], description: 'walk: distance | clock (clock = same feet for everyone); servo: angle | length' },
								damp: { type: 'number', minimum: 0.01, maximum: 5 },
								stiffness: { type: 'number', minimum: 1, maximum: 2000 },
								damping: { type: 'number', minimum: 0, maximum: 2 },
								gravity: { type: 'number', minimum: 0, maximum: 5 },
								max_offset: { type: 'number', minimum: 0, maximum: 5 },
								weight: { type: 'number', minimum: 0, maximum: 1 },
								mute: { type: 'boolean' }
							}
						}
					}
				},
				required: ['action']
			}
		}
	}
];

export const RIG_PROMPT =
	'\nRig motion (rig): look_at, copy, parent, limit, two_bone_ik, ik_chain, servo (a joint moves to an angle) stroke (a piston stop), damped_follow (trails a target with a lag) and spring_chain (a tail that swings) constraints on an object, a child part or a bone; they hold every frame on every peer. Joints are pivot groups (create_pivot), not set_pivot points.';

/** @param {string} name @param {any} args */
export async function rigTool(name, args) {
	if (name !== 'rig') return { error: 'unknown tool ' + name };
	const { runRig } = await import('./rigToolsRun.js');
	return runRig(args ?? {});
}
