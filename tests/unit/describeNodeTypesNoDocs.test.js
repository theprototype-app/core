// fable-read-958 (#954): describe_node_types still answers when the lazy node manual cannot be fetched (offline, a
// chunk a deploy replaced): the one-line descriptions are left out and the answer says so. flowTools.js does not
// load in the unit layer (runes), so this pins the wiring in its source, as agentToolGaps does.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../src/lib/ai/flowTools.js', import.meta.url), 'utf8');
const tool = src.slice(src.indexOf('export async function describeNodeTypesTool'), src.indexOf('function describeNodeTypesAnswer'));

describe('describe_node_types without the manual', () => {
	it('awaits the manual inside a try, with an empty-line fallback (red when the await can throw out of the tool)', () => {
		expect(tool).toMatch(/let nodeDoc = \(\) => '';/);
		expect(tool).toMatch(/try \{\s*\(\{ nodeDoc, nodeNote \} = await ensureNodeDocs\(\)\);\s*\} catch \{/);
		expect(tool).toMatch(/let nodeNote = \(\) => '';/);
		expect(src).toMatch(/note: \(t\) => \(mods\.has\(t\) \? '' : nodeNote\(t\)\)/); // the card's line reaches the AI
		expect(src.match(/await ensureNodeDocs\(\)/g)?.length).toBe(1);
	});
	it('says the descriptions are missing, on a good answer only', () => {
		expect(tool).toMatch(/docsMissing && answer && typeof answer === 'object' && !answer\.error/);
		expect(tool).toMatch(/answer\.docs = 'the one-line descriptions did not load/);
	});
});
