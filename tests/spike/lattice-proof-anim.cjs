// SPIKE mac-deform-lattice: PROOF 3, one page. (b) control points and forms keyed BY HAND on the timeline beside
// position (one squash-and-stretch bounce); (c) the AI's tools: deform_shape, shape_form, key_object / animate_parts
// with deform + form keys (the bounce in ONE call), and a photo of the result.
const fs = require('fs');
const path = require('path');
const { h, OUT, watchConsole, tool, primitive, frames, lat, shot, lookFrom } = require('./lattice-lib.cjs');

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1280, height: 720 } } });
	const page = A.page;
	const bad = [];
	watchConsole(page, bad);
	await page.evaluate(() => {
		const s = window.__tp.test.v1;
		const read = (store) => {
			let v;
			store.subscribe((x) => (v = x))();
			return v;
		};
		window.__lx = {
			read,
			obj: (uuid) => read(s.objectsGroup).getObjectByProperty('uuid', uuid),
			block: (uuid) => JSON.parse(JSON.stringify(read(s.objectsGroup).getObjectByProperty('uuid', uuid)?.userData?.lattice ?? null)),
			pose: (uuid) => {
				const p = s.latticeRuntime.latticePoseOf(read(s.objectsGroup).getObjectByProperty('uuid', uuid));
				return p ? Array.from(p, (v) => Math.round(v * 1e4) / 1e4) : null;
			},
			clip: (uuid) => {
				const set = s.animationPreview.getAnimSet(uuid);
				return set ? JSON.parse(JSON.stringify(set.clips[set.active])) : null;
			}
		};
	});
	const deselect = () => page.evaluate(() => window.__tp.test.v1.objectActions.applySelectionSet([]));
	const near = (a, b, eps = 2e-3) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= eps);
	/** scrub the object's clip to t, let the runtime fold the channels, read what is drawn */
	const at = async (uuid, t) => {
		// a scrub of a PLAYING clip carries on playing from there: pause first, so the frame read is the frame asked for
		await page.evaluate(({ uuid, t }) => {
			const ap = window.__tp.test.v1.animationPreview;
			ap.pause(uuid);
			ap.scrub(uuid, t);
		}, { uuid, t });
		await frames(page, 4);
		return page.evaluate((u) => ({ pose: window.__lx.pose(u), y: Math.round(window.__lx.obj(u).position.y * 1000) / 1000, stored: window.__lx.block(u).p }), uuid);
	};

	// =============================================================================================================
	console.log('== b: keyed by hand');
	// the app replays position keys FROM WHERE THE OBJECT STANDS (relative to the first key): it starts at the top
	const ball = await primitive(page, { primitive: 'Sphere', name: 'Ball', position: [0, 4.2, 0] });
	await deselect();
	await lookFrom(page, [0, 3.2, 11], [0, 2.6, 0]);
	await lat(page, 'latticeActions', 'addLattice', ball, { n: [2, 2, 2] });
	const squash = await page.evaluate((u) => window.__tp.test.v1.latticeCore.presetOffsets(window.__lx.block(u), 'squash', 0.45, 'y'), ball);
	const stretch = await page.evaluate((u) => window.__tp.test.v1.latticeCore.presetOffsets(window.__lx.block(u), 'stretch', 0.3, 'y'), ball);
	await lat(page, 'latticeActions', 'saveLatticeForm', ball, 'squash', squash);
	await lat(page, 'latticeActions', 'saveLatticeForm', ball, 'stretch', stretch);
	// THE HAND PATH: the calls the Animation panel makes (a clip, a track per channel, keys on it)
	const made = await page.evaluate((uuid) => {
		const ap = window.__tp.test.v1.animationPreview;
		const E = { in: [0.42, 0, 1, 1], out: [0, 0, 0.58, 1], io: [0.42, 0, 0.58, 1] };
		const clipId = ap.createClip(uuid, 'Bounce by hand');
		ap.updateAnim(uuid, { duration: 1.2, loop: 'loop' }, clipId);
		const track = (channel, keys) => {
			const id = ap.addTrack(uuid, channel);
			ap.updateTrack(uuid, id, { keys });
			return id;
		};
		// a position key beside a deform key, in one clip: fall (ease-in), land, rise (ease-out)
		track('pos.y', [{ t: 0, v: 4.2, ease: E.in }, { t: 0.5, v: 1, ease: E.out }, { t: 1.2, v: 4.2 }]);
		// two FORM weights: stretched while it moves fast, squashed for the contact
		track('lat.form.stretch', [{ t: 0, v: 0, ease: E.in }, { t: 0.42, v: 1, ease: E.io }, { t: 0.5, v: 0, ease: E.io }, { t: 0.68, v: 1, ease: E.out }, { t: 1.2, v: 0 }]);
		track('lat.form.squash', [{ t: 0.42, v: 0, ease: E.io }, { t: 0.5, v: 1, ease: E.io }, { t: 0.68, v: 0 }]);
		// and ONE raw control point (index 7, x): a lean on the way up, keyed on its own
		track('lat.7.x', [{ t: 0.6, v: 0, ease: E.io }, { t: 0.9, v: 0.5, ease: E.io }, { t: 1.2, v: 0 }]);
		return { clipId, applies: ['pos.y', 'lat.form.squash', 'lat.7.x', 'lat.form.nope', 'lat.99.x'].map((c) => ap.channelApplies(window.__lx.obj(uuid), c)) };
	}, ball);
	h.check(JSON.stringify(made.applies) === '[true,true,true,false,false]', 'b.1 the picker\'s rule: a form that exists and a point that exists can be keyed, others cannot: ' + JSON.stringify(made.applies));
	const clip = await page.evaluate((u) => window.__lx.clip(u), ball);
	h.check(clip.tracks.length === 4 && clip.tracks.map((t) => t.channel).join() === 'pos.y,lat.form.stretch,lat.form.squash,lat.7.x', 'b.2 ONE clip holds position, two form weights and a raw control point: ' + clip.tracks.map((t) => t.channel + ' x' + t.keys.length).join(', '));

	const strip = [];
	const samples = {};
	for (const t of [0, 0.42, 0.5, 0.68, 0.9, 1.2]) {
		samples[t] = await at(ball, t);
		strip.push(await shot(page, 'anim-hand-t' + String(t).replace('.', '_')));
	}
	const zero = new Array(24).fill(0);
	h.check(samples[0].y > 4 && near(samples[0].pose, zero), `b.3 t = 0: at the top (y ${samples[0].y}), undeformed`);
	// the raw point track (lat.7.x) owns that one number for the whole clip (it holds 0 before its first key): compare the rest
	const but21 = (a) => a.map((v, i) => (i === 21 ? 0 : v));
	h.check(near(but21(samples[0.42].pose), but21(stretch)) && samples[0.42].pose[21] === 0, 'b.4 t = 0.42 (falling fast): the drawn points ARE the stretch form (point 7\'s x is the raw track\'s)');
	h.check(Math.abs(samples[0.5].y - 1) < 0.01 && near(but21(samples[0.5].pose), but21(squash)), `b.5 t = 0.5 (landing, y ${samples[0.5].y}): the drawn points ARE the squash form`);
	const lean = samples[0.9].pose[21];
	h.check(Math.abs(lean - 0.5) < 0.01, `b.6 t = 0.9: the raw point channel leans point 7 by ${lean} m in x, over what the form weights give`);
	h.check(Object.values(samples).every((s) => s.stored.every((v) => v === 0)), 'b.7 through every scrub the STORED points stay as authored (a scrubbed or playing clip never reaches a save)');
	// play for real, then Stop + reset: the shape is the authored one again
	await page.evaluate((u) => window.__tp.test.v1.animationPreview.play(u), ball);
	await page.waitForTimeout(700);
	const playing = await page.evaluate((u) => ({ pose: window.__lx.pose(u), y: window.__lx.obj(u).position.y }), ball);
	await page.evaluate((u) => {
		window.__tp.test.v1.animationPreview.stop(u);
		window.__tp.test.v1.animationPreview.resetPreview(u);
	}, ball);
	await frames(page, 6);
	const rested = await page.evaluate((u) => window.__lx.pose(u), ball);
	h.check(playing.pose.some((v) => Math.abs(v) > 0.01) && near(rested, zero), 'b.8 it plays (deformed mid-play) and Stop gives the authored shape back');
	// the save carries the clip's lattice channels and the forms
	const saved = await page.evaluate(async (u) => {
		const payload = await window.__tp.test.v1.sessions.buildSessionPayload();
		const text = JSON.stringify(payload.animations ?? {});
		return { channels: (text.match(/"lat\.[^"]+"/g) ?? []).filter((v, i, a) => a.indexOf(v) === i), bytes: text.length };
	}, ball);
	h.check(saved.channels.length === 3, 'b.9 the saved clip holds the lattice channels as ordinary tracks: ' + saved.channels.join(' ') + ' (' + saved.bytes + ' B of animation data)');
	await page.evaluate((u) => (window.__lx.obj(u).visible = false), ball);

	// =============================================================================================================
	console.log('== c: the AI\'s tools');
	const names = await page.evaluate(() => window.__tp.test.v1.aiTools.getAiTools().map((t) => (t.function || t).name));
	h.check(names.includes('deform_shape') && names.includes('shape_form'), 'c.1 the app offers deform_shape and shape_form (' + names.length + ' tools)');
	const fam = await page.evaluate(async () => {
		const m = await import('/src/lib/agent/toolFamilies.js');
		return { deform: m.FAMILY_ACTIONS.edit_shape.deform, form: m.FAMILY_ACTIONS.edit_shape.form, families: Object.keys(m.FAMILY_ACTIONS).length };
	});
	h.check(fam.deform === 'deform_shape' && fam.form === 'shape_form', `c.2 no new connector name: edit_shape {action: "deform"} / {action: "form"} map to them (${fam.families} families, as before)`);

	// "make the ball bounce and squash when it lands": ONE call
	const b2 = await primitive(page, { primitive: 'Sphere', name: 'Bouncer', position: [-4, 4, 0] });
	await deselect();
	const histBefore = await page.evaluate(() => window.__tp.test.v1.history.historyState?.() ?? null);
	const one = await tool(page, 'key_object', {
		object: 'Bouncer',
		clip: 'Bounce',
		loop: 'loop',
		keys: [
			{ t: 0, position: [-4, 4, 0], deform: 'rest', ease: 'ease-in' },
			{ t: 0.45, position: [-4, 1.25, 0], deform: { preset: 'stretch', amount: 0.25 } },
			{ t: 0.5, position: [-4, 1, 0], deform: { preset: 'squash', amount: 0.4 }, ease: 'ease-out' },
			{ t: 0.6, position: [-4, 1.3, 0], deform: { preset: 'stretch', amount: 0.25 }, ease: 'ease-out' },
			{ t: 1.1, position: [-4, 4, 0], deform: 'rest' }
		]
	});
	console.log('INFO key_object answered ' + JSON.stringify(one).slice(0, 400));
	const b2block = await page.evaluate((u) => window.__lx.block(u), b2);
	const b2clip = await page.evaluate((u) => window.__lx.clip(u), b2);
	h.check(!one?.error && one.keyed?.includes('position') && one.keyed?.includes('form'), 'c.3 ONE key_object call keys motion and deformation: keyed ' + JSON.stringify(one?.keyed));
	h.check(b2block?.n?.join() === '2,2,2' && !!b2block.forms?.['squash-40'] && !!b2block.forms?.['stretch-25'], 'c.4 it put the lattice on the ball and kept the two shapes as forms: ' + Object.keys(b2block?.forms ?? {}).join(', '));
	const chans = (b2clip?.tracks ?? []).map((t) => t.channel);
	h.check(chans.includes('pos.y') && chans.includes('lat.form.squash-40') && chans.includes('lat.form.stretch-25'), 'c.5 the clip is the Animation panel\'s own: ' + chans.join(', '));
	const land = await at(b2, 0.5);
	const up = await at(b2, 0);
	h.check(near(land.pose, b2block.forms['squash-40']) && Math.abs(land.y - 1) < 0.01 && near(up.pose, zero), `c.6 at the landing (t 0.5, y ${land.y}) it IS squashed; at the top it is round`);
	// the person edits what the AI wrote, by hand: one more key on the AI's squash track
	const edited = await page.evaluate((u) => {
		const ap = window.__tp.test.v1.animationPreview;
		const clip = window.__lx.clip(u);
		const tr = clip.tracks.find((t) => t.channel === 'lat.form.squash-40');
		const before = tr.keys.length;
		ap.addKey(u, tr.id, 0.55, 0.6);
		return { before, after: window.__lx.clip(u).tracks.find((t) => t.channel === 'lat.form.squash-40').keys.length };
	}, b2);
	h.check(edited.after === edited.before + 1, `c.7 the person can then edit the AI's keys by hand (a key added on its squash track: ${edited.before} -> ${edited.after})`);
	// a film strip of the AI's bounce
	await lookFrom(page, [-4, 3.2, 11], [-4, 2.6, 0]);
	for (const t of [0, 0.45, 0.5, 0.6, 1.1]) {
		await at(b2, t);
		await shot(page, 'anim-ai-t' + String(t).replace('.', '_'));
	}
	// the AI checks itself: a photo
	// (the photo the AI checks itself with is taken in the agent-package run: screenshot mode photo is answered by the agent
	// dispatcher, not by this in-page executor)
	void fs;
	void path;
	void OUT;
	// undo: how many steps is the one call?
	await page.evaluate((u) => {
		window.__tp.test.v1.animationPreview.stop(u);
		window.__tp.test.v1.animationPreview.resetPreview(u);
	}, b2);
	let undos = 0;
	for (; undos < 8; undos++) {
		const left = await page.evaluate((u) => ({ lattice: !!window.__lx.block(u), tracks: window.__lx.clip(u)?.tracks.length ?? 0 }), b2);
		if (!left.lattice && !left.tracks) break;
		await page.evaluate(() => window.__tp.test.v1.history.undo());
		await frames(page, 2);
	}
	console.log('INFO undo steps to take the whole call back (incl. the hand-added key): ' + undos + ' (history before: ' + JSON.stringify(histBefore) + ')');

	// "give the blob three forms and cycle them"
	const blob = await primitive(page, { primitive: 'Sphere', name: 'Blob', position: [4, 1.2, 0] });
	await deselect();
	const d = await tool(page, 'deform_shape', { object: 'Blob', lattice: [3, 3, 3], smooth: true });
	const f1 = await tool(page, 'shape_form', { object: 'Blob', op: 'save', name: 'pear', preset: 'taper', amount: 0.7, axis: 'y' });
	const f2 = await tool(page, 'shape_form', { object: 'Blob', op: 'save', name: 'pancake', preset: 'squash', amount: 0.6, axis: 'y' });
	const f3 = await tool(page, 'shape_form', { object: 'Blob', op: 'save', name: 'screw', preset: 'twist', amount: 1.5, axis: 'y' });
	const listed = await tool(page, 'shape_form', { object: 'Blob', op: 'list' });
	h.check(!d?.error && !f1?.error && !f2?.error && !f3?.error && JSON.stringify(listed?.forms) === '["rest","pear","pancake","screw"]', 'c.9 deform_shape + three shape_form saves: forms ' + JSON.stringify(listed?.forms) + ' on a ' + JSON.stringify(listed?.lattice) + ' lattice');
	const cyc = await tool(page, 'key_object', {
		object: 'Blob',
		clip: 'Cycle',
		loop: 'loop',
		keys: [{ t: 0, form: 'pear' }, { t: 1, form: 'pancake' }, { t: 2, form: 'screw' }, { t: 3, form: 'pear' }]
	});
	const blobBlock = await page.evaluate((u) => window.__lx.block(u), blob);
	const c0 = await at(blob, 0), c1 = await at(blob, 1), c15 = await at(blob, 1.5), c2 = await at(blob, 2);
	const mixed = blobBlock.forms.pancake.map((v, i) => (v + blobBlock.forms.screw[i]) / 2);
	const far = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
	console.log('INFO cycle: ' + JSON.stringify(cyc).slice(0, 300) + ' | clip ' + JSON.stringify((await page.evaluate((u) => window.__lx.clip(u), blob))?.tracks.map((t) => [t.channel, t.keys.map((k) => [k.t, k.v])])).slice(0, 600));
	console.log('INFO cycle distances: t0-pear ' + far(c0.pose, blobBlock.forms.pear).toFixed(4) + ', t1-pancake ' + far(c1.pose, blobBlock.forms.pancake).toFixed(4) + ', t2-screw ' + far(c2.pose, blobBlock.forms.screw).toFixed(4) + ', t1.5-mix ' + far(c15.pose, mixed).toFixed(4) + '; t0 pose all zero: ' + c0.pose.every((v) => v === 0));
	h.check(!cyc?.error && near(c0.pose, blobBlock.forms.pear) && near(c1.pose, blobBlock.forms.pancake) && near(c2.pose, blobBlock.forms.screw), 'c.10 one key_object call cycles them: at 0 s it is the pear, at 1 s the pancake, at 2 s the screw');
	h.check(near(c15.pose, mixed, 0.02), 'c.11 and half way (1.5 s) it is half pancake, half screw (the weights cross-fade)');
	await lookFrom(page, [4, 3, 8], [4, 1.2, 0]);
	for (const t of [0, 1, 1.5, 2]) {
		await at(blob, t);
		await shot(page, 'forms-cycle-t' + String(t).replace('.', '_'));
	}
	// the other way to change form: shape_form apply = a blend, no clip
	await page.evaluate((u) => {
		window.__tp.test.v1.animationPreview.stop(u);
		window.__tp.test.v1.animationPreview.resetPreview(u);
	}, blob);
	await frames(page, 4);
	const ap1 = await tool(page, 'shape_form', { object: 'Blob', op: 'apply', name: 'pancake', seconds: 0.6, ease: 'spring' });
	await page.waitForTimeout(250);
	const midBlend = await page.evaluate((u) => window.__lx.pose(u), blob);
	await page.waitForTimeout(700);
	const endBlend = await page.evaluate((u) => window.__lx.pose(u), blob);
	h.check(!ap1?.error && !near(midBlend, blobBlock.forms.pancake) && near(endBlend, blobBlock.forms.pancake), 'c.12 shape_form apply blends there over the seconds asked (spring ease) and lands on the form');
	const nope = await tool(page, 'shape_form', { object: 'Blob', op: 'apply', name: 'cube' });
	h.check(/no form "cube" \(it has: rest, pear, pancake, screw\)/.test(nope?.error ?? ''), 'c.13 a wrong name is refused in words the AI can act on: ' + nope?.error);
	// animate_parts takes the same keys (the object's own keys: a parts clip has no channel for them)
	const viaParts = await tool(page, 'animate_parts', { object: 'Blob', clip: 'Pulse', keys: [{ t: 0, deform: 'rest' }, { t: 0.4, deform: { preset: 'stretch', amount: 0.2 } }, { t: 0.8, deform: 'rest' }] });
	h.check(!viaParts?.error && viaParts.keyed?.includes('form'), 'c.14 animate_parts {keys} takes form / deform keys too (it writes the same clip): ' + JSON.stringify(viaParts).slice(0, 160));
	// deform_shape on a wrong target, and apply
	const light = await tool(page, 'deform_shape', { object: 'no such thing', preset: 'squash' });
	h.check(/no object/.test(light?.error ?? ''), 'c.15 an unknown object is refused: ' + light?.error);

	h.check(bad.length === 0, 'no shader error in the console' + (bad.length ? ': ' + bad[0] : ''));
	const errs = h.pageErrors(A);
	h.check(errs.length === 0, 'no page error' + (errs.length ? ': ' + String(errs[0]).slice(0, 300) : ''));
	await h.finish(browser);
});
