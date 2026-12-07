// 63 PG4: the smallest complete game, built only from the Game Kit and the HUD (the steps are beside it)
module.exports = {
	kind: 'game',
	slug: 'starter-dash',
	title: 'Starter Dash',
	description:
		'The smallest complete game: press Start, walk onto the five gold coins, "You win!" and Play again. Built only from the Game Kit and the HUD (no module, no code), so it exports for itch.io, CrazyGames or any static host and runs with no internet. Touch stick and jump on phones.',
	author: 'theprototype',
	license: 'CC0-1.0',
	tags: ['starter', 'casual', 'export', 'touch'],
	objects: [],
	view: { pos: [-10, 10, 10], target: [0, 1.5, 0] },
	agentSteps: require('./_starter-dash-steps.cjs')
};
