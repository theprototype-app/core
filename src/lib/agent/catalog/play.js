// 2.0 D0, the one tool catalog: the play family (2.0: split from run), one entry per action (`full` = the tool's own name).
// Plain data. This folder loads in plain Node and imports nothing from the app (tests/unit/toolCatalog.test.js).
// The text and fields here ARE the tool: the app list, tools/agent/catalog.json and the Worker list are made from it.
export default {
	family: 'play',
	actions: {
		play: {
			full: 'play_mode',
			wasAction: ['run.play'],
			title: 'Start or stop Play on the person\'s screen',
			marks: { destructive: false },
			actionBrief: 'Start / stop Play on the person\'s own screen, never VR / AR; Stop puts their view back. Stop a Play they started only when they ask. from: start | here | look sets where this run starts; their own choice stays.',
			description: 'Start or stop Play on the person\'s OWN screen, never anyone else\'s: do start (here: true = Play here, from where their editor view is; from: start | here | look for this run only), stop, status. Always on the screen, never VR or AR. Stop puts their editor view back where it was (viewBack). The first time the person is asked on their screen (Always / This time / No, per app): call again with the confirmId. Not in a headset, not while they type or drag, not during a recording. Start Play only when the person asks for it or to test with press_game. A Play the person started themselves (status startedBy: \'person\') is stopped only when they ask.',
			permission: 'ask once',
			parameters: {
				type: 'object',
				properties: {
					do: { type: 'string', enum: ['start', 'stop', 'status'], description: 'default status' },
					here: { type: 'boolean', description: 'start: Play here (where their view is) instead of at the spawn' },
					from: {
						type: 'string',
						enum: ['start', 'here', 'look'],
						description: 'start, this run only: start = the scene\'s start point, here = where their view is (the surface under it), look = the surface at the centre of their view. Omitted = their own \'Play starts from\' choice. Never changes that choice.'
					},
					confirmId: { type: 'string', description: 'from a needsConfirm answer' },
					wait: { type: 'number', description: 'with confirmId: seconds to wait (at most 60)' }
				}
			}
		},
		press: {
			full: 'press_game',
			wasAction: ['run.press'],
			title: 'Press a game button as a player',
			marks: { destructive: true },
			actionBrief: 'As a player in their Play: a HUD control (hud + value) or an object (click). Counts for everyone.',
			description: 'Press as a player in the person\'s Play (their tab must be in Play: play_mode start): hud = a HUD element id (a button presses, a toggle flips or takes value true / false, a slider takes value a number, a dropdown or tabs takes value an option or its index) or click = an object uuid or exact name (fires its On Click nodes). The answer lists the nodes that fired, the game state before and after and the HUD. A press is a real game event for everyone in the session, as if the person pressed it. Only what the player sees can be pressed; never a text field. The first time the person is asked (Always / This time / No): call again with the confirmId.',
			permission: 'ask once',
			parameters: {
				type: 'object',
				properties: {
					hud: { type: 'string', description: 'a HUD element id (hud list gives them)' },
					value: {
						anyOf: [{ type: 'boolean' }, { type: 'number' }, { type: 'string' }],
						description: 'toggle: true / false; slider: a number; dropdown / tabs: an option or its index'
					},
					click: { type: 'string', description: 'an object uuid or exact name' },
					confirmId: { type: 'string', description: 'from a needsConfirm answer' },
					wait: { type: 'number', description: 'with confirmId: seconds to wait (at most 60)' }
				}
			}
		}
	}
};
