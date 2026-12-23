// NODE-10: the agent's near-miss node names live on the definitions (`aliases`). This pins the members the
// hand-kept table in ai/flowTools.js had when it moved: a new alias is added to its definition AND here.
import { describe, test, expect } from 'vitest';
import { coreNodeAliases, coreNodeTypes, coreRegistryErrors } from '../../src/lib/nodes/index.js';
import { registryErrors } from '../../src/lib/nodes/registry.js';
import { matchNodeType } from '../../src/lib/ai/nodeTypeMatch.js';

/** alias -> type, as the table read before the move */
const PINNED = {
	// the scene's storm
	bolt: 'lightning',
	thunder: 'lightning',
	strike: 'lightning',
	storm: 'setstorm',
	onthunder: 'onlightning',
	onstrike: 'onlightning',
	rotate: 'spin',
	rotation: 'spin',
	// gaps-logic-nodes
	orbitdemo: 'turntable',
	showcase: 'turntable',
	productspin: 'turntable',
	carousel: 'turntable',
	enterarea: 'onarea',
	onnear: 'onarea',
	onapproach: 'onarea',
	walkin: 'onarea',
	zone: 'onarea',
	rotator: 'spin',
	patrol: 'pathpatrol',
	path: 'pathpatrol',
	waypoints: 'pathpatrol',
	walk: 'pathpatrol',
	move: 'pathpatrol',
	color: 'setcolor',
	colorchange: 'setcolor',
	jump: 'bounce',
	hop: 'bounce',
	flash: 'blink',
	wobble: 'shake',
	click: 'onclick',
	key: 'keypress',
	keyboard: 'keypress',
	particles: 'particle',
	emitter: 'particle',
	weight: 'mass',
	restitution: 'bounciness',
	torque: 'angularvelocity',
	playanimation: 'playanim',
	play_animation: 'playanim',
	startanimation: 'playanim',
	start_animation: 'playanim',
	stopanimation: 'playanim',
	animate: 'playanim',
	opendoor: 'rotateto',
	door: 'rotateto',
	swing: 'oscillate',
	sway: 'oscillate',
	pendulum: 'oscillate',
	oscillator: 'oscillate',
	tween: 'moveto',
	turnto: 'rotateto',
	grow: 'scaleto',
	lighttoggle: 'lightswitch',
	lightonoff: 'lightswitch',
	lamp: 'lightswitch',
	hover: 'highlight',
	hoverhighlight: 'highlight',
	glow: 'highlight',
	button: 'pressbutton',
	press: 'pressbutton',
	pushbutton: 'pressbutton',
	sit: 'sitspot',
	seat: 'sitspot',
	chair: 'sitspot',
	sofa: 'sitspot',
	dim: 'lightintensity',
	dimmer: 'lightintensity',
	lightfade: 'lightintensity',
	colorcycle: 'lightcycle',
	colourcycle: 'lightcycle',
	disco: 'lightcycle',
	depth: 'reliefdepth',
	emboss: 'reliefdepth',
	wind: 'windsway',
	winch: 'ropelength',
	fan: 'windzone',
	windtunnel: 'windzone',
	blower: 'windzone',
	weather: 'setrain',
	wet: 'wetness',
	soak: 'wetness',
	dry: 'wetness',
	heat: 'wetzone',
	sprinkler: 'wetzone',
	water: 'waterflow',
	river: 'waterflow',
	flowingwater: 'waterflow',
	animal: 'ambientanimal',
	ambient: 'ambientanimal',
	critter: 'ambientanimal',
	pet: 'ambientanimal',
	graze: 'ambientanimal',
	cat: 'ambientanimal',
	dog: 'ambientanimal',
	fish: 'ambientanimal',
	bird: 'ambientanimal',
	deer: 'ambientanimal',
	grab: 'grabbable',
	pickup: 'grabbable',
	carry: 'grabbable',
	holdable: 'grabbable',
	flipflop: 'latch',
	hold: 'latch',
	flag: 'latch',
	memory: 'latch',
	remember: 'latch',
	sticky: 'latch',
	togglestate: 'latch',
	wait: 'delay',
	sleep: 'delay',
	timeout: 'delay',
	cooldown: 'delay',
	after: 'delay',
	defer: 'delay',
	steps: 'sequence',
	chain: 'sequence',
	stagger: 'sequence',
	sequencer: 'sequence',
	cascade: 'sequence',
	oneshot: 'once',
	firstonly: 'once',
	onlyonce: 'once',
	triggeronce: 'once',
	firsttime: 'once',
	single: 'once',
	// sound-nodes-a: the beat and pattern nodes
	beat: 'onbeat',
	metronome: 'onbeat',
	clock: 'onbeat',
	tempo: 'onbeat',
	bar: 'onbeat',
	beatpulse: 'onbeat',
	euclidean: 'euclid',
	bjorklund: 'euclid',
	rhythm: 'euclid',
	pattern: 'euclid',
	drumpattern: 'euclid',
	scale: 'scalenote',
	chord: 'scalenote',
	degree: 'scalenote',
	scaledegree: 'scalenote',
	arp: 'arpeggio',
	arpeggiator: 'arpeggio',
	brokenchord: 'arpeggio',
	randomnote: 'randomkey',
	melody: 'randomkey',
	generative: 'randomkey',
	randommelody: 'randomkey'
};

describe('node aliases come from the definitions', () => {
	test('the generated map has exactly the pinned members', () => {
		expect({ ...coreNodeAliases() }).toEqual(PINNED);
		expect(coreRegistryErrors()).toEqual([]);
	});
	test('the matcher resolves through it, and a real type or an inherited name never does', () => {
		const types = coreNodeTypes();
		expect(matchNodeType('Rotate', types, coreNodeAliases())).toBe('spin');
		expect(matchNodeType('flip-flop', types, coreNodeAliases())).toBe('latch');
		expect(matchNodeType('constructor', types, coreNodeAliases())).toBeNull();
		expect(matchNodeType('spin', types, coreNodeAliases())).toBe('spin');
	});
	test('the build check refuses a bad alias', () => {
		const def = (/** @type {any} */ more) => ({ type: 'a', label: 'A', defaults: {}, sockets: { out: 'effect' }, card: 'EffectNode', ...more });
		const errs = (/** @type {any[]} */ nodes) => registryErrors([{ group: 'G', nodes }]);
		expect(errs([def({ aliases: ['Bad Name'] })])[0]).toMatch(/alias "Bad Name" must be lowercase/);
		expect(errs([def({ aliases: ['x'] }), def({ type: 'b', aliases: ['x'] })])[0]).toMatch(/alias "x" is also given by G › a/);
		expect(errs([def({ aliases: ['b'] }), def({ type: 'b' })])[0]).toMatch(/alias "b" is a node type/);
		expect(errs([def({ aliases: 'x' })])[0]).toMatch(/aliases is not an array/);
	});
});
