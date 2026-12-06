// Hands-free Phase 0 lab page. Stand-alone: no app code, no network except the optional server voice.
import { DEFAULTS, LevelDetector, Segmenter, playbackStats, soundEndSec, tailGuardMs, suggestTailGuard, median, maxOf } from './detector.js';

const Q = new URLSearchParams(location.search);
const MUTE = Q.has('mute'); // tests: output gain 0
const FAST = Q.has('fast'); // tests: short runs
const DUR = { room: FAST ? 2 : 30, quietMin: FAST ? 4 : 60, gap: FAST ? 0.6 : 2, settle: FAST ? 0.5 : 1.5 };
const STORE = 'voiceHfRoomLab.v1';
const $ = (id) => document.getElementById(id);
const r1 = (x) => (Number.isFinite(x) ? Math.round(x * 10) / 10 : null);

const TEXT = {
	en: {
		short: 'Done. I added a red cube.',
		mid: 'I placed the lamp on the table and turned it a little to the left, so the light falls on the cube.',
		long: 'Here is the plan. First I will build the floor and four walls, then add a door on the north side and two windows facing the garden. After that I will put a sofa, a low table and a lamp in the corner, and set the light to a warm evening colour. When that is done I can add a few plants and a rug, and you can tell me what to change.'
	},
	ru: {
		short: 'Готово. Я добавил красный куб.',
		mid: 'Я поставил лампу на стол и немного повернул её влево, чтобы свет падал на куб.',
		long: 'Вот план. Сначала я построю пол и четыре стены, потом добавлю дверь с северной стороны и два окна в сад. После этого поставлю диван, низкий столик и лампу в углу, и сделаю свет тёплым, вечерним. Когда это будет готово, я могу добавить растения и ковёр, а вы скажете, что поменять.'
	}
};
const PHRASES = {
	en: ['Add a red cube.', 'Put it on the table next to the lamp.', 'Add a red cube ... (pause) ... and put it on the table.', 'Make the walls a bit lighter, um ... warmer.', 'Yes.', 'Stop.', 'Undo that.'],
	ru: ['Добавь красный куб.', 'Поставь его на стол рядом с лампой.', 'Добавь красный куб ... (пауза) ... и поставь его на стол.', 'Сделай стены чуть светлее, э ... теплее.', 'Да.', 'Стоп.', 'Отмени это.']
};

// ---------- results (kept in localStorage so a reload loses nothing) ----------
const R = load() || fresh();
const P = { ...DEFAULTS, ...(R.params || {}) };
function fresh() {
	return { lab: 'voice-hf-room phase0', v: 1, startedAt: new Date().toISOString(), ua: navigator.userAgent, runs: [], ticks: {}, setup: {}, notes: '' };
}
function load() {
	try {
		return JSON.parse(localStorage.getItem(STORE));
	} catch {
		return null;
	}
}
function save() {
	R.params = P;
	R.savedAt = new Date().toISOString();
	try {
		localStorage.setItem(STORE, JSON.stringify(R));
	} catch {
		/* private mode: keep in memory */
	}
	$('summary').textContent = JSON.stringify(summary(), null, 1);
}
function setup() {
	return { device: $('device').value, output: $('output').value, lang: $('lang').value, tv: $('tv').checked, people: Number($('people').value) || 1 };
}
let runSeq = R.runs.reduce((m, r) => Math.max(m, r.id || 0), 0);
function newRun(kind, extra = {}) {
	const run = { id: ++runSeq, kind, at: new Date().toISOString(), setup: setup(), mic: micSnap(), params: { ...P }, ...extra };
	R.runs.push(run);
	save();
	return run;
}

// ---------- audio ----------
let ctx, stream, track, out, det;
const frames = []; // {t ms (AudioContext clock), db, floor, voice}
const subs = new Set();
let micInfo = null;
let openedAt = 0;
/** The room floor is a 3 s minimum: measure only once it has settled after the microphone opened. */
const warm = () => until(openedAt + DEFAULTS.floorWindowMs + 500);

async function openMic() {
	const AC = window.AudioContext || window.webkitAudioContext;
	ctx = new AC();
	await ctx.resume();
	stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
	track = stream.getAudioTracks()[0];
	const src = ctx.createMediaStreamSource(stream);
	out = ctx.createGain();
	out.gain.value = MUTE ? 0 : 1;
	out.connect(ctx.destination);
	const sink = ctx.createGain();
	sink.gain.value = 0;
	sink.connect(ctx.destination);
	det = new LevelDetector(P);
	openedAt = ctx.currentTime * 1000;
	let tapKind = 'worklet';
	if (ctx.audioWorklet && window.AudioWorkletNode) {
		await ctx.audioWorklet.addModule('level.worklet.js');
		const tap = new AudioWorkletNode(ctx, 'level-tap');
		tap.port.onmessage = (e) => onLevel(e.data.t, e.data.db);
		src.connect(tap);
		tap.connect(sink);
	} else {
		tapKind = 'scriptProcessor';
		const sp = ctx.createScriptProcessor(1024, 1, 1);
		const n = Math.round(ctx.sampleRate * 0.02);
		let acc = 0;
		let cnt = 0;
		let t0 = 0;
		sp.onaudioprocess = (e) => {
			const ch = e.inputBuffer.getChannelData(0);
			for (let i = 0; i < ch.length; i++) {
				if (cnt === 0) t0 = e.playbackTime + i / ctx.sampleRate;
				acc += ch[i] * ch[i];
				if (++cnt === n) {
					const rms = Math.sqrt(acc / n);
					onLevel(t0, rms > 0 ? Math.max(-120, 20 * Math.log10(rms)) : -120);
					acc = 0;
					cnt = 0;
				}
			}
		};
		src.connect(sp);
		sp.connect(sink);
	}
	track.addEventListener('ended', () => note('microphone track ended'));
	const s = track.getSettings ? track.getSettings() : {};
	micInfo = {
		tap: tapKind,
		sampleRate: ctx.sampleRate,
		outputLatency: Number.isFinite(ctx.outputLatency) ? ctx.outputLatency : null,
		baseLatency: Number.isFinite(ctx.baseLatency) ? ctx.baseLatency : null,
		echoCancellation: s.echoCancellation ?? null,
		noiseSuppression: s.noiseSuppression ?? null,
		autoGainControl: s.autoGainControl ?? null,
		trackRate: s.sampleRate ?? null,
		channelCount: s.channelCount ?? null,
		label: track.label || ''
	};
	R.lastMic = micInfo;
	$('micInfo').textContent = Object.entries(micInfo).map(([k, v]) => `${k}: ${v}`).join('\n');
	$('stateN').textContent = 'microphone open';
	for (const b of ['roomGo', 'echoGo', 'synthGo', 'talkGo', 'bargeGo', 'bargeQuiet']) $(b).disabled = false;
	$('openMic').disabled = true;
	$('openMic').textContent = 'Microphone open';
	save();
}
function micSnap() {
	if (!ctx) return null;
	return { ...micInfo, outputLatency: Number.isFinite(ctx.outputLatency) ? ctx.outputLatency : null, trackState: track?.readyState };
}
function now() {
	return ctx.currentTime * 1000;
}
function onLevel(tSec, db) {
	const r = det.step(db);
	const f = { t: tSec * 1000, db: r1(db), floor: r1(r.floor), voice: r.voice };
	frames.push(f);
	if (frames.length > 6000) frames.splice(0, 1000); // keep about 2 minutes
	for (const fn of subs) fn(f);
	meter(f);
}
let meterPending = null;
function meter(f) {
	meterPending = f;
	if (meter.raf) return;
	meter.raf = requestAnimationFrame(() => {
		meter.raf = 0;
		const m = meterPending;
		const pct = (db) => Math.max(0, Math.min(100, ((db + 90) / 90) * 100));
		$('lvl').style.width = pct(m.db) + '%';
		$('flr').style.left = pct(m.floor) + '%';
		$('lvlN').textContent = Math.round(m.db);
		$('flrN').textContent = Math.round(m.floor);
		$('dot').classList.toggle('v', m.voice);
	});
}
const wait = (ms) => new Promise((res) => setTimeout(res, ms));
/** Resolve when the frame clock has passed tMs (AudioContext ms), so the frames for it are in. */
function until(tMs) {
	return new Promise((res) => {
		if (frames.length && frames[frames.length - 1].t >= tMs) return res();
		const fn = (f) => {
			if (f.t >= tMs) {
				subs.delete(fn);
				res();
			}
		};
		subs.add(fn);
	});
}

// ---------- page audio (the reply voice) ----------
const clips = new Map();
function decode(ab) {
	return new Promise((res, rej) => {
		const p = ctx.decodeAudioData(ab, res, rej);
		if (p && p.then) p.then(res, rej);
	});
}
async function clip(len) {
	const lang = $('lang').value;
	const url = $('ttsUrl').value.trim();
	const key = `${url ? 'srv' : 'file'}:${lang}-${len}`;
	if (clips.has(key)) return clips.get(key);
	let ab;
	if (url) {
		const res = await fetch(url, {
			method: 'POST',
			headers: { 'content-type': 'application/json', ...($('ttsKey').value ? { authorization: `Bearer ${$('ttsKey').value}` } : {}) },
			body: JSON.stringify({ model: 'tts-1', input: TEXT[lang][len], voice: $('ttsVoice').value || 'alloy', response_format: 'mp3' })
		});
		if (!res.ok) throw new Error(`server voice: HTTP ${res.status}`);
		ab = await res.arrayBuffer();
	} else {
		ab = await (await fetch(`clips/${lang}-${len}.mp3`)).arrayBuffer();
	}
	const buf = await decode(ab);
	const c = { key, len, lang, source: url ? 'server' : 'file', text: TEXT[lang][len], buf, soundEnd: soundEndSec(buf.getChannelData(0), buf.sampleRate) };
	clips.set(key, c);
	return c;
}
let cur = null;
/** Plays a clip through the page's own audio graph. Resolves at its end or stop. */
function play(c) {
	return new Promise((res) => {
		const src = ctx.createBufferSource();
		src.buffer = c.buf;
		src.connect(out);
		const t0 = ctx.currentTime + 0.05;
		src.start(t0);
		const p = { key: c.key, startMs: t0 * 1000, soundEndMs: (t0 + c.soundEnd) * 1000, bufEndMs: (t0 + c.buf.duration) * 1000, stoppedAt: null, src };
		cur = p;
		dispatchEvent(new CustomEvent('lab:play', { detail: { key: c.key } }));
		src.onended = () => {
			if (cur === p) cur = null;
			p.endedAt = now();
			if (p.stoppedAt !== null) p.soundEndMs = Math.min(p.soundEndMs, p.stoppedAt);
			delete p.src;
			dispatchEvent(new CustomEvent('lab:ended', { detail: { key: c.key, stopped: p.stoppedAt !== null } }));
			res(p);
		};
	});
}
function stopPlay() {
	if (!cur) return null;
	cur.stoppedAt = now();
	try {
		cur.src.stop();
	} catch {
		/* already ended */
	}
	return cur.stoppedAt;
}
function beep(atSec) {
	const o = ctx.createOscillator();
	const g = ctx.createGain();
	o.frequency.value = 880;
	g.gain.value = 0.15;
	o.connect(g).connect(out);
	o.start(atSec);
	o.stop(atSec + 0.08);
}

// ---------- UI helpers ----------
function line(el, html) {
	const d = document.createElement('div');
	d.className = 'line';
	d.innerHTML = html;
	$(el).prepend(d);
	return d;
}
function ticks(container, store, options, cb) {
	const box = document.createElement('div');
	box.className = 'ticks';
	for (const [v, label] of options) {
		const b = document.createElement('button');
		b.dataset.v = v;
		b.textContent = label;
		if (store.tick === v) b.classList.add('on');
		b.onclick = () => {
			store.tick = v;
			for (const x of box.children) x.classList.toggle('on', x === b);
			if (cb) cb(v);
			save();
		};
		box.append(b);
	}
	container.append(box);
}
function note(text) {
	(R.events ||= []).push({ at: new Date().toISOString(), text });
	save();
}
function busy(btn, on, label) {
	$(btn).disabled = on;
	if (label) $(btn).textContent = label;
}

// ---------- 2. quiet room ----------
async function runRoom() {
	busy('roomGo', true, 'Listening...');
	await warm();
	const seg = new Segmenter(P);
	const ev = [];
	const t0 = now();
	const fn = (f) => ev.push(...seg.feed(f.voice, f.t));
	subs.add(fn);
	const floors = [];
	const fl = (f) => floors.push(f.floor);
	subs.add(fl);
	await until(t0 + DUR.room * 1000);
	subs.delete(fn);
	subs.delete(fl);
	const starts = ev.filter((e) => e.type === 'start').length;
	const run = newRun('room', {
		seconds: DUR.room,
		starts,
		ends: ev.filter((e) => e.type === 'end').length,
		drops: ev.filter((e) => e.type === 'drop').length,
		startsPerMin: r1((starts * 60) / DUR.room),
		floorMedDb: r1(median(floors))
	});
	line('roomOut', `${run.setup.tv ? 'TV on' : 'TV off'}: <b>${starts}</b> false starts in ${DUR.room} s (room ${run.floorMedDb} dB)`);
	busy('roomGo', false, 'Start again');
}

// ---------- 3. echo and tail ----------
async function runEcho() {
	busy('echoGo', true, 'Playing...');
	await warm();
	const res = [];
	try {
		for (const len of ['short', 'mid', 'short']) {
			const c = await clip(len);
			await wait(DUR.gap * 1000);
			const base = det.floor.value;
			const p = await play(c);
			await until(p.soundEndMs + P.tailWindowMs);
			const st = playbackStats(frames, p.startMs, p.soundEndMs, base, P);
			res.push({ clip: c.key, source: c.source, baseFloorDb: r1(base), padMs: Math.round(p.bufEndMs - p.soundEndMs), ...st });
		}
	} catch (e) {
		line('echoOut', `error: ${e.message}`);
		busy('echoGo', false, 'Start again');
		return;
	}
	const latMs = (micSnap().outputLatency || 0) * 1000;
	const run = newRun('echo', {
		plays: res,
		tailMaxMs: maxOf(res.map((x) => x.tailMs)),
		echoPeakMaxDb: maxOf(res.map((x) => x.echoPeakDb)),
		voiceFracMax: maxOf(res.map((x) => x.voiceFrac)),
		suggestedTailGuardMs: suggestTailGuard(res.map((x) => x.tailMs), latMs),
		currentGuardMs: tailGuardMs(latMs / 1000, P.tailGuardMs)
	});
	line(
		'echoOut',
		`${run.setup.output}: tail <b>${run.tailMaxMs} ms</b> (worst of 3), echo peak ${run.echoPeakMaxDb} dB over the room, ` +
			`heard as voice ${Math.round(run.voiceFracMax * 100)} % of the time. Guard now ${run.currentGuardMs} ms; suggested ${run.suggestedTailGuardMs} ms.`
	);
	busy('echoGo', false, 'Start again');
}

// ---------- 4. speechSynthesis ----------
async function runSynth() {
	if (!('speechSynthesis' in window)) {
		newRun('synth', { supported: false });
		line('synthOut', 'This browser has no speechSynthesis.');
		return;
	}
	busy('synthGo', true, 'Speaking...');
	const lang = $('lang').value;
	const u = new SpeechSynthesisUtterance(TEXT[lang].mid);
	u.lang = lang === 'ru' ? 'ru-RU' : 'en-US';
	const base = det.floor.value;
	const callAt = now();
	let startAt = null;
	let endAt = null;
	const done = new Promise((res) => {
		u.onstart = () => (startAt = now());
		u.onend = () => {
			endAt = now();
			res();
		};
		u.onerror = (e) => {
			endAt = now();
			res(e);
		};
	});
	speechSynthesis.speak(u);
	await Promise.race([done, wait(20000)]);
	const endKnown = endAt !== null;
	const playEnd = endKnown ? endAt : now();
	await until(playEnd + P.tailWindowMs);
	const st = playbackStats(frames, startAt ?? callAt, playEnd, base, P);
	const echo = R.runs.filter((r) => r.kind === 'echo' && r.setup.output === setup().output);
	const run = newRun('synth', {
		supported: true,
		voices: speechSynthesis.getVoices().length,
		startFired: startAt !== null,
		endFired: endKnown,
		startDelayMs: startAt !== null ? Math.round(startAt - callAt) : null,
		baseFloorDb: r1(base),
		pageEchoPeakDb: echo.length ? echo[echo.length - 1].echoPeakMaxDb : null,
		...st
	});
	line(
		'synthOut',
		`system voice: echo peak <b>${run.echoPeakDb} dB</b> over the room (page audio: ${run.pageEchoPeakDb ?? 'not run yet'}), ` +
			`heard as voice ${Math.round((run.voiceFrac || 0) * 100)} %, tail ${run.tailMs} ms` +
			`${run.endFired ? '' : ', <b>end event never came</b>'}${run.startFired ? '' : ', start event never came'}`
	);
	busy('synthGo', false, 'Start again');
}

// ---------- 5. talk, half-duplex ----------
const T = { on: false, state: 'off', run: null, ld: null, seg: null, openAt: 0, turn: null, n: 0, timer: 0 };
function talkState(s) {
	T.state = s;
	const words = { off: '-', listening: 'Listening', hearing: 'Listening (hearing you)', thinking: 'Thinking', speaking: 'Speaking (tap to stop)' };
	$('talkState').textContent = words[s];
	$('talkState').className = 'state ' + s;
	$('talkStop').disabled = s !== 'speaking';
	$('stateN').textContent = T.on ? `talk: ${s}` : 'microphone open';
}
function talkFrame(f) {
	if (T.state === 'speaking' || T.state === 'thinking' || f.t < T.openAt) {
		if (f.voice) T.run.gatedVoiceFrames++;
		return;
	}
	const r = T.ld.step(f.db);
	if (T.turn && !T.turn.endAt) {
		T.turn.peakDb = Math.max(T.turn.peakDb ?? -120, f.db);
		if (r.voice) (T.turn._lv ||= []).push(f.db);
	}
	for (const ev of T.seg.feed(r.voice, f.t)) {
		if (ev.type === 'start') {
			if ($('hanging').checked) T.seg.setSilence(P.hangingSilenceMs);
			T.turn = { n: ++T.n, onset: Math.round(ev.onset), startAt: Math.round(ev.t), sinceOpenMs: Math.round(ev.onset - T.openAt), silenceMs: T.seg.silenceMs };
			T.turn.soonAfterOpen = T.turn.sinceOpenMs < 1500 && T.n > 1;
			talkState('hearing');
		} else if (ev.type === 'drop') {
			T.run.dropped.push({ onset: Math.round(ev.onset), voiceMs: ev.voiceMs, sinceOpenMs: T.turn?.sinceOpenMs ?? null });
			line('talkOut', `dropped: ${ev.voiceMs} ms of sound (under ${P.minTurnMs} ms)`);
			T.turn = null;
			talkState('listening');
			save();
		} else if (ev.type === 'end') {
			Object.assign(T.turn, { endAt: Math.round(ev.t), voiceMs: ev.voiceMs, spanMs: Math.round(ev.t - T.turn.silenceMs - ev.onset), voiceMedDb: r1(median(T.turn._lv || [])), floorDb: r1(r.floor) });
			delete T.turn._lv;
			reply(T.turn);
		}
	}
}
async function reply(turn) {
	talkState('thinking');
	const c = await clip(turn.n % 2 ? 'short' : 'mid');
	if (!T.on) return;
	talkState('speaking');
	const p = play(c);
	turn.replyStart = Math.round(cur.startMs);
	turn.replyAfterEndMs = Math.round(cur.startMs - turn.endAt);
	turn.clip = c.key;
	const done = await p;
	const lat = (micSnap().outputLatency || 0) * 1000;
	turn.stopped = done.stoppedAt !== null;
	turn.guardMs = turn.stopped ? Math.round(lat) : tailGuardMs(lat / 1000, P.tailGuardMs);
	const endMs = turn.stopped ? done.stoppedAt : done.bufEndMs;
	T.openAt = endMs + turn.guardMs;
	if ($('cue').checked) beep(Math.max(ctx.currentTime, T.openAt / 1000 - 0.1));
	T.run.turns.push(turn);
	const d = line(
		'talkOut',
		`turn ${turn.n}: ${turn.voiceMs} ms of voice at ${turn.voiceMedDb} dB (room ${turn.floorDb}), sent after ${turn.silenceMs} ms of silence` +
			`${turn.stopped ? ', <b>you stopped the reply</b>' : ''}${turn.soonAfterOpen ? ', <b>began only ' + turn.sinceOpenMs + ' ms after the microphone reopened</b>' : ''}`
	);
	ticks(d, turn, [
		['right', 'felt right'],
		['cut', 'cut me off'],
		['slow', 'too slow'],
		['self', 'it heard itself']
	]);
	// T.ld was not fed while the reply played, so its room floor is the one from before the reply
	const waitMs = T.openAt - now();
	clearTimeout(T.timer);
	T.timer = setTimeout(() => T.on && talkState('listening'), Math.max(0, waitMs));
	save();
}
function talkStop() {
	if (T.state !== 'speaking') return;
	const at = stopPlay();
	if (at !== null) (T.run.stops ||= []).push({ at: Math.round(at), how: talkStop.how || 'button' });
	talkStop.how = null;
}
function talkToggle() {
	if (T.on) {
		T.on = false;
		subs.delete(talkFrame);
		stopPlay();
		clearTimeout(T.timer);
		talkState('off');
		T.run.endedAt = new Date().toISOString();
		save();
		$('talkGo').textContent = 'Start';
		return;
	}
	T.on = true;
	T.n = 0;
	T.ld = new LevelDetector(P);
	T.seg = new Segmenter(P);
	T.openAt = 0;
	T.run = newRun('talk', { hanging: $('hanging').checked, cue: $('cue').checked, turns: [], dropped: [], gatedVoiceFrames: 0 });
	subs.add(talkFrame);
	$('talkGo').textContent = 'End';
	talkState('listening');
}

// ---------- 6. headphones: interruption by voice ----------
const B = { on: false, quiet: false, run: null };
async function bargeLoop(quiet) {
	B.on = true;
	B.quiet = quiet;
	busy('bargeGo', true);
	busy('bargeQuiet', true);
	$('bargeEnd').disabled = false;
	B.run = newRun('barge', { quiet, stops: [], playedMs: 0, clips: 0 });
	const until0 = now() + DUR.quietMin * 1000;
	while (B.on && (!quiet || now() < until0)) {
		const c = await clip('long');
		const seg = new Segmenter({ ...P, startMs: P.bargeMs });
		let stop = null;
		let playing = false;
		const fn = (f) => {
			if (!playing) return;
			for (const ev of seg.feed(f.voice, f.t)) {
				if (ev.type === 'start' && !stop) {
					const at = stopPlay();
					stop = { onset: Math.round(ev.onset), firedAt: Math.round(ev.t), delayMs: Math.round(ev.t - ev.onset), audioStopAt: at === null ? null : Math.round(at) };
				}
			}
		};
		subs.add(fn);
		const pr = play(c);
		playing = true;
		const startMs = cur.startMs;
		const quietTimer = quiet ? setTimeout(() => B.on && stopPlay(), Math.max(0, until0 - now())) : 0;
		const p = await pr;
		clearTimeout(quietTimer);
		playing = false;
		subs.delete(fn);
		B.run.clips++;
		B.run.playedMs += Math.round((p.stoppedAt ?? p.bufEndMs) - startMs);
		if (stop) {
			stop.sincePlayMs = Math.round(stop.onset - startMs);
			stop.tick = quiet ? 'false' : null;
			B.run.stops.push(stop);
			const d = line('bargeOut', `stopped ${stop.delayMs} ms after the voice began (${(stop.sincePlayMs / 1000).toFixed(1)} s into the reply)`);
			if (!quiet)
				ticks(d, stop, [
					['spoke', 'I spoke'],
					['false', 'I did not speak']
				]);
			save();
			await wait(DUR.settle * 1000); // let the person finish
		} else {
			await wait(DUR.gap * 500);
		}
	}
	const r = B.run;
	r.minutes = r1(r.playedMs / 60000);
	if (quiet) {
		r.falseStopsPerMin = r.playedMs ? r1(r.stops.length / (r.playedMs / 60000)) : null;
		line('bargeOut', `silent minute on ${r.setup.output}: <b>${r.stops.length}</b> stops by itself in ${r.minutes} min`);
	}
	save();
	B.on = false;
	busy('bargeGo', false, 'Start');
	busy('bargeQuiet', false, 'Silent minute');
	$('bargeEnd').disabled = true;
}

// ---------- summary ----------
function summary() {
	const by = (k) => R.runs.filter((r) => r.kind === k);
	const outputs = [...new Set(R.runs.map((r) => r.setup?.output))].filter(Boolean);
	const s = { runs: R.runs.length, params: { ...P }, perOutput: {} };
	for (const o of outputs) {
		const echo = by('echo').filter((r) => r.setup.output === o);
		const synth = by('synth').filter((r) => r.setup.output === o && r.supported);
		const barge = by('barge').filter((r) => r.setup.output === o);
		const quietB = barge.filter((r) => r.quiet);
		const live = barge.filter((r) => !r.quiet).flatMap((r) => r.stops);
		const qMin = quietB.reduce((a, r) => a + r.playedMs, 0) / 60000;
		s.perOutput[o] = {
			tailMaxMs: maxOf(echo.map((r) => r.tailMaxMs)),
			suggestedTailGuardMs: maxOf(echo.map((r) => r.suggestedTailGuardMs)),
			pageEchoPeakDb: maxOf(echo.map((r) => r.echoPeakMaxDb)),
			synthEchoPeakDb: maxOf(synth.map((r) => r.echoPeakDb)),
			synthEndMissing: synth.filter((r) => !r.endFired).length,
			bargeDelayMedMs: median(live.filter((x) => x.tick !== 'false').map((x) => x.delayMs)),
			bargeFalseTicked: live.filter((x) => x.tick === 'false').length,
			falseStopsPerMin: qMin ? r1(quietB.reduce((a, r) => a + r.stops.length, 0) / qMin) : null
		};
	}
	const room = by('room');
	s.room = {
		tvOffStartsPerMin: median(room.filter((r) => !r.setup.tv).map((r) => r.startsPerMin)),
		tvOnStartsPerMin: median(room.filter((r) => r.setup.tv).map((r) => r.startsPerMin))
	};
	const turns = by('talk').flatMap((r) => r.turns);
	const count = (v) => turns.filter((t) => t.tick === v).length;
	s.talk = {
		turns: turns.length,
		right: count('right'),
		cut: count('cut'),
		slow: count('slow'),
		heardItself: count('self'),
		soonAfterOpen: turns.filter((t) => t.soonAfterOpen).length,
		dropped: by('talk').reduce((a, r) => a + r.dropped.length, 0),
		voiceMedDb: median(turns.map((t) => t.voiceMedDb)),
		voiceMinMedDb: turns.length ? Math.min(...turns.map((t) => t.voiceMedDb ?? 0)) : null,
		floorMedDb: median(turns.map((t) => t.floorDb))
	};
	s.ticks = R.ticks;
	return s;
}
function download() {
	R.notes = $('notes').value;
	R.setup = setup();
	R.summary = summary();
	save();
	const blob = new Blob([JSON.stringify(R, null, 1)], { type: 'application/json' });
	const a = document.createElement('a');
	const dev = (R.setup.device || 'device').replace(/[^\w-]+/g, '-').slice(0, 40);
	a.href = URL.createObjectURL(blob);
	a.download = `hf-room-${dev}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`;
	document.body.append(a);
	a.click();
	setTimeout(() => {
		URL.revokeObjectURL(a.href);
		a.remove();
	}, 1000);
}

// ---------- wiring ----------
function paramsUi() {
	const keys = ['voiceDb', 'absMinDbfs', 'startMs', 'bargeMs', 'silenceMs', 'hangingSilenceMs', 'tailGuardMs', 'minTurnMs', 'tailWindowMs'];
	for (const k of keys) {
		const l = document.createElement('label');
		l.innerHTML = `${k} <input type="number" step="1" data-k="${k}" value="${P[k]}">`;
		l.querySelector('input').onchange = (e) => {
			P[k] = Number(e.target.value);
			if (det) det.p[k] = P[k];
			$('silMs').textContent = P.silenceMs;
			$('hangMs').textContent = P.hangingSilenceMs;
			save();
		};
		$('params').append(l);
	}
	$('silMs').textContent = P.silenceMs;
	$('hangMs').textContent = P.hangingSilenceMs;
}
function phrasesUi() {
	$('phrases').innerHTML = '';
	for (const p of PHRASES[$('lang').value]) {
		const li = document.createElement('li');
		li.textContent = p;
		$('phrases').append(li);
	}
}
function init() {
	const s = R.setup || {};
	if (s.device) $('device').value = s.device;
	if (s.output) $('output').value = s.output;
	if (s.lang) $('lang').value = s.lang;
	$('tv').checked = !!s.tv;
	if (s.people) $('people').value = s.people;
	$('notes').value = R.notes || '';
	for (const el of document.querySelectorAll('.dur[data-k=room]')) el.textContent = DUR.room;
	for (const id of ['device', 'output', 'lang', 'tv', 'people'])
		$(id).addEventListener('change', () => {
			R.setup = setup();
			phrasesUi();
			save();
		});
	$('notes').addEventListener('input', () => {
		R.notes = $('notes').value;
		save();
	});
	for (const box of document.querySelectorAll('.ticks[data-q]')) {
		const q = box.dataset.q;
		for (const b of box.querySelectorAll('button')) {
			const key = `${q}:${setup().output}`;
			b.classList.toggle('on', R.ticks[key] === b.dataset.v);
			b.onclick = () => {
				R.ticks[`${q}:${setup().output}`] = b.dataset.v;
				for (const x of box.querySelectorAll('button')) x.classList.toggle('on', x === b);
				save();
			};
		}
	}
	paramsUi();
	phrasesUi();
	const guard = (fn) => () =>
		fn().catch((e) => {
			note(`error: ${e.message}`);
			alert(e.message);
		});
	$('openMic').onclick = guard(openMic);
	$('roomGo').onclick = guard(runRoom);
	$('echoGo').onclick = guard(runEcho);
	$('synthGo').onclick = guard(runSynth);
	$('talkGo').onclick = talkToggle;
	$('talkStop').onclick = () => ((talkStop.how = 'button'), talkStop());
	$('talkState').onclick = () => ((talkStop.how = 'tap'), talkStop());
	addEventListener('keydown', (e) => {
		if (e.key === 'Escape') {
			talkStop.how = 'esc';
			talkStop();
		}
	});
	$('bargeGo').onclick = guard(() => bargeLoop(false));
	$('bargeQuiet').onclick = guard(() => bargeLoop(true));
	$('bargeEnd').onclick = () => {
		B.on = false;
		stopPlay();
	};
	$('download').onclick = download;
	$('clear').onclick = () => {
		if (!confirm('Clear all results on this device?')) return;
		localStorage.removeItem(STORE);
		location.reload();
	};
	document.addEventListener('visibilitychange', () => document.hidden && note('tab hidden'));
	save();
}
init();

// Test hook (the e2e reads state; nothing in the page depends on it).
window.__lab = {
	R,
	P,
	frames,
	summary,
	get talk() {
		return T.state;
	},
	get barge() {
		return B.on;
	},
	get playing() {
		return !!cur;
	}
};
