// 63 PG4: the smallest complete game, built from the Game Kit, the HUD and the node library (the steps are beside it)
module.exports = {
	kind: 'game',
	slug: 'starter-dash',
	title: 'Starter Dash',
	description:
		'The smallest complete game: press Start, walk onto the five gold coins, "You win!" and Play again. Built from the Game Kit, the HUD and two nodes of the node library, Pickup and Tally (no module, no code of its own), so it exports for itch.io, CrazyGames or any static host and runs with no internet. Touch stick and jump on phones.',
	author: 'theprototype',
	license: 'CC0-1.0',
	tags: ['starter', 'casual', 'export', 'touch'],
	objects: [],
	view: { pos: [0, 10, 15.5], target: [0, 0, 0.5] },
	agentSteps: require('./_starter-dash-steps.cjs')
};
