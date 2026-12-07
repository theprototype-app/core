// agent-tooling-l2 (b): one line per agent at session end: calls, bytes sent / received, errors.
// Pure: the bridge notes each tool call here; the line is logged when the session closes.

/** @returns {{ note: (args: any, result: any) => void, line: (who?: string) => string, stats: () => { calls: number, sent: number, received: number, errors: number } }} */
export function createTally() {
	let calls = 0;
	let sent = 0;
	let received = 0;
	let errors = 0;
	const bytes = (/** @type {any} */ v) => {
		try {
			return Buffer.byteLength(typeof v === 'string' ? v : JSON.stringify(v ?? null));
		} catch {
			return 0;
		}
	};
	return {
		note(args, result) {
			calls++;
			sent += bytes(args ?? {});
			received += bytes(result?.content ?? result);
			if (result?.isError) errors++;
		},
		stats: () => ({ calls, sent, received, errors }),
		line(who = 'agent') {
			return who + ' session: ' + calls + ' calls, ' + sent + ' B sent, ' + received + ' B received, ' + errors + ' errors';
		}
	};
}
