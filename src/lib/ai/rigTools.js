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
import { aiTool } from '../agent/catalog/index.js';

export const RIG_TOOL_NAMES = ['rig'];

/** the kinds as the tool says them → the stored kind (constraintCore CONSTRAINT_KINDS); `parent` = copy + offset */
export const RIG_KINDS = Object.freeze(['look_at', 'copy', 'parent', 'limit', 'two_bone_ik', 'ik_chain', 'walk', 'servo', 'stroke', 'damped_follow', 'spring_chain']); // 65 walk; 65-servo: + servo, stroke; 96 R6: + damped_follow, spring_chain
export const RIG_MAX_PER_CALL = 16;

/** the two worked builds the row asks for (help text; the e2e `agent-rig` replays both) */
export const RIG_RECIPES = Object.freeze({
	hydraulic_arm:
		'HYDRAULIC ARM (a piston between a base and an arm): 1. create_objects Base (a box) and Arm (a long box); set_pivot {group: true, objects: [Arm], at: the shoulder point, name: "Shoulder"} so the arm turns about the shoulder. ' +
		'2. Barrel = a Cylinder standing on its mount point on the Base; set_pivot {group: true, objects: [Barrel], at: its bottom end, name: "Barrel mount"}. Rod = a thinner Cylinder hanging from its mount point on the Arm; set_pivot {group: true, objects: [Rod], at: its top end, name: "Rod mount"}; nest Rod mount in Shoulder (update_objects parentUuid) so it rides the arm. ' +
		'3. rig set [{object: "Barrel mount", kind: "look_at", target: "Rod mount", aim: "+y"}, {object: "Rod mount", kind: "look_at", target: "Barrel mount", aim: "-y"}, {object: "Shoulder", kind: "limit", z: [0, 60]}]. ' +
		'4. Turn Shoulder (update_objects rotation, a flow node, animate_parts): the barrel and the rod stay on one line and slide in each other, and the arm stops at 0 and 60 degrees.',
	leg_reaches_point:
		'LEG REACHES A POINT (two-bone IK on plain parts): 1. create_objects Thigh, Shin (Cylinders) and Foot (a box) hanging in a line under the Body. ' +
		'2. Build the joints from the foot up, each a pivot group: set_pivot {group: true, objects: [Foot], at: the ankle, name: "Ankle"}; set_pivot {group: true, objects: [Shin, Ankle], at: the knee, name: "Knee"}; set_pivot {group: true, objects: [Thigh, Knee], at: the hip, name: "Hip"}; nest Hip in Body (update_objects parentUuid). ' +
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

export const RIG_AI_TOOLS = [
	aiTool('rig')
];

export const RIG_PROMPT =
	'\nRig motion (rig): look_at, copy, parent, limit, two_bone_ik, ik_chain, servo (a joint moves to an angle) stroke (a piston stop), damped_follow (trails a target with a lag) and spring_chain (a tail that swings) constraints on an object, a child part or a bone; they hold every frame on every peer. Joints are pivot groups (set_pivot {group: true}), not set_pivot points.';

/** @param {string} name @param {any} args */
export async function rigTool(name, args) {
	if (name !== 'rig') return { error: 'unknown tool ' + name };
	const { runRig } = await import('./rigToolsRun.js');
	return runRig(args ?? {});
}
