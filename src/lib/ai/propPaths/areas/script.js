// 107b-props (I1): area `script` — the Script and behaviour nodes in the object's OWN flow graph, as the Code
// window shows them: name, kind, length, the error it raises now, and the Library file it is bound to. One
// write: file = null puts the node back on inline code (unbindScriptNode: ordinary nodedata + one flownodes
// undo entry). BINDING a node to a Library file pushes that file to every peer's Explorer, and sharing a file
// with the session stays the person's own action (roadmap 107 F1), so a path never binds: the person picks
// "Use file…" in the Code window. The code itself is update_flow_nodes {data: {code}} / edit_behaviour.
import { get } from 'svelte/store';
import { registerArea } from '../core.js';
import { graphOf, scriptErrors } from '../../../../stores/flowStore.js';
import { assetSrcOf, CODE_NODE_TYPES, unbindScriptNode } from '$lib/scriptAssets.js';

/** @param {any} o */
const codeNodes = (o) => (/** @type {any} */ (graphOf(o?.uuid))?.nodes ?? []).filter((/** @type {any} */ n) => CODE_NODE_TYPES.includes(n?.type) && /^[A-Za-z0-9_-]+$/.test(String(n.id)));
/** @param {any} o @param {string} id */
const nodeIn = (o, id) => codeNodes(o).find((/** @type {any} */ n) => n.id === id);

registerArea({
	id: 'script',
	label: 'Script nodes',
	target: 'object',
	applies: (o) => codeNodes(o).length > 0,
	notHere: () => 'its flow graph has no Script or behaviour node',
	fields(o) {
		/** @type {import('../core.js').FieldDef[]} */
		const f = [];
		for (const n of codeNodes(o)) {
			const id = String(n.id);
			f.push(
				{ key: id + '.name', label: 'Name', type: 'string', readOnly: true, get: (x) => nodeIn(x, id)?.data?.name ?? nodeIn(x, id)?.data?.label ?? '' },
				{ key: id + '.kind', label: 'Node', type: 'string', readOnly: true, get: (x) => nodeIn(x, id)?.type },
				{ key: id + '.lines', label: 'Lines of code', type: 'int', readOnly: true, get: (x) => String(nodeIn(x, id)?.data?.code ?? '').split('\n').length },
				{ key: id + '.error', label: 'Error now', type: 'string', readOnly: true, get: () => /** @type {any} */ (get(scriptErrors))?.[id] ?? null },
				{
					key: id + '.file',
					label: 'Library file it runs',
					type: 'string',
					nullable: true,
					note: 'null = back to inline code; binding a file is the person\'s own "Use file…" in the Code window (it shares the file)',
					get: (x) => assetSrcOf(nodeIn(x, id))?.name ?? null
				}
			);
		}
		return f;
	},
	write(o, patch) {
		/** @type {string[]} */
		const errors = [];
		for (const [k, v] of Object.entries(patch)) {
			const id = k.slice(0, -'.file'.length);
			if (v !== null) errors.push('script.' + k + ': binding a node to a Library file shares that file with everyone in the session, so the person does it (Code window, Use file…); null unbinds');
			else unbindScriptNode(id, o.uuid);
		}
		return { errors };
	}
});
