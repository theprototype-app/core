// Applied before first paint (src/app.html loads this synchronously in <head>). A file and not an
// inline <script>: 69 T3's Content-Security-Policy allows no inline script.
// apply the saved theme before first paint (themes.js takes over after)
try {
	var savedTheme = localStorage.getItem('theme');
	if (savedTheme) {
		document.documentElement.dataset.theme = savedTheme;
		if (savedTheme === 'light') document.documentElement.classList.remove('dark');
	}
} catch (e) {}
// 53 (A5): reduced motion, before first paint ($lib/motion.js takes over after)
try {
	var motionPref = localStorage.getItem('ui:motion');
	var reduceMotion = motionPref === 'reduce' || (motionPref !== 'full' && !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches));
	document.documentElement.dataset.motion = reduceMotion ? 'reduce' : 'full';
} catch (e) {}
// 53 (A1): the saved UI scale, before first paint ($lib/uiScale.js takes over after)
try {
	var savedScale = parseFloat(localStorage.getItem('ui:scale') || '');
	if (savedScale >= 90 && savedScale <= 150 && savedScale !== 100) document.documentElement.style.setProperty('--ui-scale', String(Math.round(savedScale / 10) / 10));
	if (savedScale >= 120 && savedScale <= 150) document.documentElement.dataset.uiLarge = '';
} catch (e) {}
// 1.99.1: the Connect bar the person removed in Edit positions stays removed from the first paint (the prerendered
// page draws it until Controls mounts; Controls keeps data-cx-off in step after that)
try {
	var savedBar = JSON.parse(localStorage.getItem('controlsLayout') || 'null');
	if (savedBar && savedBar.connect === false) document.documentElement.dataset.cxOff = '';
	if (savedBar && savedBar.connectMore === false) document.documentElement.dataset.cxmoreOff = '';
} catch (e) {}
// mac-browser-floor: THE UNSUPPORTED-BROWSER MESSAGE. Measured before it: a Safari 15.4-16.3 engine parses
// SvelteKit's start chunk but not the page's (class static blocks, regex lookbehind) and showed a bare
// "500 Internal Error"; an older engine fails on the start chunk and kept the PRERENDERED page, the app's
// chrome with nothing behind it ("Connecting...", dead buttons). Neither said why. This file is a
// classic ES5 script, so it still runs there: it tests a
// few things every floor browser has and the older ones lack, and if one is missing it covers the page
// with one plain sentence. The floor itself lives in browser-floor.config.js; the block below is
// generated from it (node scripts/check-browser-floor.cjs --write) and the postbuild check fails when
// it is stale.
// FLOOR:begin (generated from browser-floor.config.js, do not edit)
var TP_FLOOR_TEXT = 'Chrome or Edge 111, Firefox 114, Safari 16.4 (iPhone and iPad: iOS 16.4) or newer, with WebGL 2';
// FLOOR:end
// Below-floor tests: each is present in Chrome/Edge 111, Firefox 114 and Safari 16.4, so a floor browser
// never sees the message; a browser older than the floor can still slip past them and fail later.
function tpBelowFloor() {
	var missing = [];
	try {
		new RegExp('(?<=a)b');
	} catch (e) {
		missing.push('regular-expression lookbehind');
	}
	if (typeof structuredClone !== 'function') missing.push('structuredClone');
	if (typeof Array.prototype.findLast !== 'function') missing.push('Array findLast');
	if (!('noModule' in document.createElement('script'))) missing.push('JavaScript modules');
	return missing;
}
function tpShowFloorMessage(missing) {
	var box = document.createElement('div');
	box.id = 'unsupported-browser';
	box.setAttribute('role', 'alert');
	box.style.cssText = 'position:fixed;inset:0;top:0;left:0;right:0;bottom:0;z-index:2147483647;background:#111827;color:#f3f4f6;font:16px/1.5 system-ui,sans-serif;padding:24px;overflow:auto';
	var h = document.createElement('h1');
	h.style.cssText = 'font-size:20px;margin:0 0 12px';
	h.appendChild(document.createTextNode('This browser is too old for theprototype.app'));
	var p = document.createElement('p');
	p.style.cssText = 'margin:0 0 12px;max-width:40em';
	p.appendChild(document.createTextNode('It needs ' + TP_FLOOR_TEXT + '. Update this browser, or open the page in another one.'));
	var d = document.createElement('p');
	d.style.cssText = 'margin:0;color:#9ca3af;font-size:13px';
	d.appendChild(document.createTextNode('Missing here: ' + missing.join(', ') + '.'));
	box.appendChild(h);
	box.appendChild(p);
	box.appendChild(d);
	document.body.appendChild(box);
}
try {
	var tpMissing = tpBelowFloor();
	if (tpMissing.length) {
		document.documentElement.setAttribute('data-unsupported-browser', '');
		if (document.body) tpShowFloorMessage(tpMissing);
		else document.addEventListener('DOMContentLoaded', function () { tpShowFloorMessage(tpMissing); });
	}
} catch (e) {}
// mac-browser-floor: Promise.withResolvers is Chrome 119 / Firefox 121 / Safari 17.4, newer than the floor,
// and @xyflow/svelte 1.x calls it with no guard (store fitView, in the index page's boot). Filled here so
// the node editor's fit-view works on every floor browser instead of throwing a TypeError.
if (typeof Promise !== 'undefined' && typeof Promise.withResolvers !== 'function') {
	Promise.withResolvers = function () {
		var resolve, reject;
		var promise = new this(function (res, rej) {
			resolve = res;
			reject = rej;
		});
		return { promise: promise, resolve: resolve, reject: reject };
	};
}
// stale-tab-500: THE STALE-CODE CARD BEFORE THE APP IS UP. A tab restored or reopened with the previous release's
// page asks for hashed chunks that are gone. When a route chunk fails, SvelteKit shows its own bare "500 Internal
// Error"; when an entry chunk fails, the prerendered page stays dead. The app's own notice (src/lib/chunkReload.js)
// cannot help: it is in the code that did not load. This file has a stable name and loads before every chunk, so it
// shows the card itself, until chunkReload.js takes over (it sets __tpAppUp and removes a card already shown: the
// boot survived that failure). Never an automatic reload.
// src/routes/+error.svelte calls tpShowReloadCard for anything else that reaches SvelteKit's error page.
var TP_CHUNK_RE = /dynamically imported module|error loading dynamically|importing a module script failed|unable to preload|not a valid javascript mime type/i;
var tpStaleSeen = false;
function tpShowReloadCard() {
	if (!document.body) return document.addEventListener('DOMContentLoaded', tpShowReloadCard);
	if (document.getElementById('stale-boot') || document.documentElement.hasAttribute('data-unsupported-browser')) return;
	var make = function (tag, css, text) {
		var el = document.createElement(tag);
		el.style.cssText = css;
		if (text) el.appendChild(document.createTextNode(text));
		return el;
	};
	var box = make('div', 'position:fixed;top:0;left:0;right:0;bottom:0;z-index:2147483646;display:flex;align-items:center;justify-content:center;background:#111827;color:#f3f4f6;font:16px/1.5 system-ui,sans-serif;padding:24px');
	box.id = 'stale-boot';
	box.setAttribute('role', 'alert');
	var card = make('div', 'max-width:24em;background:#1f2937;border:1px solid #374151;border-radius:12px;padding:24px;text-align:center');
	card.appendChild(make('h1', 'font-size:20px;margin:0 0 8px', tpStaleSeen ? 'A new version is ready' : 'This page did not load'));
	card.appendChild(make('p', 'margin:0 0 16px;color:#d1d5db', tpStaleSeen ? 'Part of the app could not load. Reload to keep working.' : 'Reload to try again.'));
	var button = make('button', 'font:inherit;font-weight:600;min-height:44px;padding:8px 24px;border:0;border-radius:8px;background:#2563eb;color:#fff;cursor:pointer', 'Reload');
	button.type = 'button';
	button.onclick = function () {
		location.reload();
	};
	card.appendChild(button);
	box.appendChild(card);
	document.body.appendChild(box);
}
function tpNoteBootChunkFailure() {
	tpStaleSeen = true;
	if (!window.__tpAppUp) tpShowReloadCard();
}
if (typeof window !== 'undefined' && window.addEventListener) {
	// vite's preload helper: a lazy import (every route chunk) or its CSS failed
	window.addEventListener('vite:preloadError', tpNoteBootChunkFailure);
	// the entry chunks are imported by the page itself, outside that helper
	window.addEventListener('unhandledrejection', function (event) {
		var reason = event && event.reason;
		if (TP_CHUNK_RE.test(String((reason && reason.message) || reason || ''))) tpNoteBootChunkFailure();
	});
	window.tpShowReloadCard = tpShowReloadCard;
}
