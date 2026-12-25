// HELPER BONES THAT TURN HALF AS FAR (a LEAF: no three). Skin held by two bones alone gets thin where they meet: at a right
// angle an elbow loses about a sixth of its volume. With a helper at the joint that turns half as far, the skin bends in two
// smaller steps and keeps most of it. A helper sits beside the bone it follows: same parent, same place.

/** the joints of the four-leg preset that get one: elbow, wrist, knee, hock and paw, neck and head (a tail gained nothing) */
const JOINT = /^(?:[FH](?:Lower|Foot|Toe)[LR]|Neck\d?|Head)$/;
/** the limbs those joints stand in, each a line of bones from root to tip */
const LADDERS = [/^(?:Chest|Neck\d?|Head)$/, /^F(?:Upper|Lower|Foot|Toe)L$/, /^F(?:Upper|Lower|Foot|Toe)R$/, /^H(?:Upper|Lower|Foot|Toe)L$/, /^H(?:Upper|Lower|Foot|Toe)R$/];
/** a helper's name: the bone it follows plus this */
export const HALF = '_half'; // how it finds that bone again: halfMark.js

/** which bones of this list get a helper @param {{name: string, parent: number}[]} bones @returns {number[]} */
export const halvesOf = (bones) => bones.flatMap((b, i) => (b.parent >= 0 && JOINT.test(b.name) ? [i] : []));

/** the limbs, as places in the list @param {{name: string}[]} bones @returns {number[][]} */
export const laddersOf = (bones) => LADDERS.map((r) => bones.flatMap((b, i) => (r.test(b.name) ? [i] : []))).filter((l) => l.length > 1);

/** the helpers as bones of the list, in the order bodyWeights numbers them @param {{name: string, parent: number, head: number[], tail: number[]}[]} bones @param {number[]} halves */
export const helperBones = (bones, halves) => halves.map((i) => ({ name: bones[i].name + HALF, parent: bones[i].parent, head: [...bones[i].head], tail: [...bones[i].tail], half: bones[i].name }));
