// An agent's build or import says "created" only when the object's meshes are on the wire to the other peers
// (wire/sendTrack.js). Before, the answer came at once and the meshes left half a second and one export later: the
// agent's next edit overtook them, and the others held an empty object while that edit kept the sender's page busy.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createSendTrack, sentWithin } from '../../src/lib/wire/sendTrack.js';

const tick = () => new Promise((r) => setTimeout(r, 0));
const read = (/** @type {string} */ p) => readFileSync(new URL('../../' + p, import.meta.url), 'utf8');

describe('a send is done when its meshes are on the wire', () => {
	it('a slow export holds the answer back, and the next edit with it', async () => {
		/** @type {string[]} */
		const wire = [];
		const track = createSendTrack();
		wire.push('root');
		// the tool's answer, and the edit the agent makes as soon as it has the answer
		const answered = sentWithin(track.done, 1000).then((how) => wire.push('answer:' + how, 'edit'));
		// half a second later the walk starts two exports and ends
		track.begin();
		track.begin();
		track.close();
		await tick();
		expect(wire).toEqual(['root']);
		wire.push('mesh 1');
		track.end();
		await tick();
		expect(wire).toEqual(['root', 'mesh 1']);
		wire.push('mesh 2');
		track.end();
		await answered;
		expect(wire).toEqual(['root', 'mesh 1', 'mesh 2', 'answer:sent', 'edit']);
	});

	it('an object with nothing to export is done when the walk ends', async () => {
		const track = createSendTrack();
		let done = false;
		void track.done.then(() => (done = true));
		await tick();
		expect(done).toBe(false);
		track.close();
		expect(await track.done).toBe(true);
	});

	it('a send that was given up says so, and a late export cannot turn it around', async () => {
		const track = createSendTrack();
		track.begin();
		track.drop();
		track.end();
		track.close();
		expect(await track.done).toBe(false);
		expect(await sentWithin(track.done, 1000)).toBe('dropped');
	});

	it('an exporter that never answers does not hold the caller for ever', async () => {
		const track = createSendTrack();
		track.begin();
		track.close();
		/** @type {number[]} */
		const waits = [];
		const how = await sentWithin(track.done, 30000, (fn, ms) => (waits.push(ms), fn()));
		expect(how).toBe('late');
		expect(waits).toEqual([30000]);
	});

	it('no send to wait for is no wait', async () => {
		expect(await sentWithin(null)).toBe('sent');
	});
});

describe('the import path waits for it', () => {
	it('sendObjects hands its track to the walk and returns it', () => {
		const src = read('src/lib/commandsHandler.svelte.js');
		const fn = src.slice(src.indexOf('export function sendObjects('), src.indexOf('function inSceneObjects('));
		expect(fn).toMatch(/sendObject\(conn, element, groupid, \{[^}]*\btrack\b[^}]*\}\)/);
		expect(fn).toMatch(/return track\.done;\s*\}\s*$/m);
		// each glTF export is counted from its start to its answer, failed or not, and so is the wait for the writer itself
		const walk = src.slice(src.indexOf('export function sendObject(conn'), src.indexOf('function countObjects('));
		expect(walk.match(/track\?\.begin\(\)/g)?.length).toBe(2);
		expect(walk.match(/track\?\.end\(\)/g)?.length).toBe(3);
	});

	it('an agent import answers after the send, outside its undo step', () => {
		const files = read('src/lib/fileHandler.svelte.js');
		expect(files).toMatch(/const sent = sendObjects\(\/\*\* @type \{any\} \*\/ \(null\), imported\);/);
		expect(files).toMatch(/const sent = addImported\(parsed\.root, label, position\);\s*opts\.onSent\?\.\(sent\);/);
		const tool = read('src/lib/ai/importShape.js');
		const body = tool.slice(tool.indexOf('export async function importShapeTool('), tool.indexOf('async function replaceFromImport('));
		const wait = body.indexOf('await sentWithin(sent)');
		expect(wait).toBeGreaterThan(body.lastIndexOf("endHistoryBatch('Import ' + stem)"));
		expect(wait).toBeLessThan(body.indexOf('created: [{ uuid'));
		expect(wait).toBeGreaterThan(0);
	});
});
