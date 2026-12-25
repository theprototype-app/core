// @ts-nocheck
// The AI's way in: the same call the connected AI and the assistant make, a question to the person answered with its allowing button.
import { settle, enter } from './world.js';
const YES = ['OK', 'Allow once', 'Yes', 'This time', 'Do it', 'Delete', 'Clear', 'Replace', 'Apply', 'Run it', 'Run', 'Allow'];
export async function call(W, name, args) {
	const { executeAiTool } = await W.load('lib/ai/tools.js');
	const run = async (a) => {
		enter(W);
		let done = false, out;
		executeAiTool(name, a, { physics: true, person: true, by: 'Claude' }).then((r) => ((done = true), (out = r)), (e) => ((done = true), (out = { error: 'threw ' + e.stack })));
		for (let i = 0; i < 300 && !done; i++) await settle(W, 2, false);
		for (let i = 0; i < 400 && !done; i++) (await new Promise((r) => setTimeout(r, 50)), await settle(W, 1));
		return done ? out : { error: 'never answered' };
	};
	let r = await run(args);
	if (r?.needsConfirm) {
		const ask = await W.load('lib/ai/personAsk.js');
		for (const label of YES) if (ask.answerNewestAsk(label)) break;
		await settle(W);
		r = await run({ confirmId: r.confirmId, wait: 1 });
	}
	return r;
}
export const refused = (r) => (!r || r.needsConfirm || r.cancelled ? 'no answer' : r.error ?? (Array.isArray(r.errors) && r.errors.length ? JSON.stringify(r.errors) : null));
