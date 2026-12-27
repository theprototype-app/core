// ADD SKELETON: HOW THE WINDOW LOOKS AND STARTS. The screens read their layout only from here, so another pick changes
// this file and nothing else. A leaf: no imports.
export const ADD_SKELETON = Object.freeze({
	points: 'guess', // the app guesses all points, the maker fixes them
	move: 'drag', // drag the point itself
	magnifier: true,
	names: /** @type {'unsure' | 'all' | 'none'} */ ('unsure'), // 'unsure' = a name only beside a point the app is not sure of; 'all'; 'none'
	unsureColour: 'orange',
	after: Object.freeze(['bones', 'movement', 'keep']), // show the bones, then try a movement, then the Keep button
	keepMovements: true, // Keep also keeps the movements that were tried
	view: 'side' // the first view: 'side' or 'front'
});

/** sizes in CSS pixels */
export const ADD_SKELETON_LAYOUT = Object.freeze({
	card: Object.freeze({ width: 320, left: 12, top: 76 }), // on a phone the card is the full width, at the bottom
	reach: 30, // how near a press must be to take a point
	magnifier: Object.freeze({ size: 132, zoom: 2.4, above: 104 }),
	near: 0.42 // how much of the animal's length fills the screen when one point is looked at
});
