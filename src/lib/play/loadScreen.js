// THE PLAY PAGE'S LOADING SCREEN, drawn. The markup (#tp-load) and its CSS are in the page itself
// (loadShell.js, written by the build of src/routes/play/+page.svelte), so the screen is there at the first paint, before this code;
// here are only plain DOM writes from the one store (loadGate.js). Small on purpose: every play
// link pays for it.
import { get } from 'svelte/store';
import { sceneLoad } from '../sceneLoader';
import { loadView, releaseLoad, playWaits, isHeld } from './loadHold.js';
import { startLoadGate, markLoadSeen } from './loadGate.js';
import { levelLoading } from '../gameLevels/loading.js';
import { failedRows, spokenLine } from './loadProgress.js';

export { markLoadSeen };

export function startLoadScreen() {
	startLoadGate({ hold: true });
	const root = document.getElementById('tp-load');
	if (!root) return;
	const q = (/** @type {string} */ sel) => /** @type {HTMLElement} */ (root.querySelector(sel));
	const name = q('h1');
	const bar = q('.bar');
	const line = q('.line');
	const spoken = q('.sr');
	const list = q('ul');
	const button = /** @type {HTMLButtonElement} */ (q('button'));
	const pic = q('.pic');
	const parts = /** @type {HTMLElement[]} */ ([...bar.children]);

	/** the start: the game's own Play button takes the press (its full screen, its VR choice) */
	button.onclick = () => {
		const waits = playWaits();
		releaseLoad();
		if (!waits) document.getElementById('embed-play')?.click();
	};
	sceneLoad.subscribe((job) => {
		// a load's first name is a stand-in until the file says its own
		if (job?.name && !/^scene$/i.test(job.name)) name.textContent = job.name;
		const url = /** @type {any} */ (job)?.picture;
		if (typeof url === 'string' && /^https:\/\//.test(url)) pic.style.backgroundImage = 'url(' + JSON.stringify(url) + ')';
	});
	levelLoading.subscribe((v) => root.classList.toggle('under', !!v.active));
	let was = '';
	const draw = (/** @type {import('./loadProgress.js').LoadView | null} */ view) => {
		// after the start the screen never comes back (what still loads far away loads quietly)
		if (!view || !isHeld()) {
			root.hidden = true;
			return;
		}
		// the end with nothing to tell = the start
		if (view.step === 'done' && !view.failed.length) return releaseLoad();
		root.hidden = false;
		view.parts.forEach((v, i) => {
			parts[i].classList.toggle('moving', v === 'moving');
			/** @type {HTMLElement} */ (parts[i].firstChild).style.width = v === 'moving' ? '' : v * 100 + '%';
		});
		line.textContent = view.line || 'Loading';
		const say = spokenLine(view);
		if (say !== was) spoken.textContent = was = say;
		const ended = view.step === 'done';
		bar.classList.toggle('bad', ended);
		list.hidden = !ended;
		if (ended && !list.childElementCount)
			for (const row of failedRows(view.failed)) list.appendChild(document.createElement('li')).textContent = row;
		button.hidden = !(ended || view.startAnyway);
		button.textContent = ended ? 'Start' : 'Start anyway';
		button.classList.toggle('main', ended);
	};
	// a fault while drawing ends the hold: no full screen stays over a game that cannot draw it
	loadView.subscribe((view) => {
		try {
			draw(view);
		} catch {
			releaseLoad();
		}
	});
}
