<!-- 2.0 CHANGELOG fragment (lane 20-lib-shape, LIB-01 a + b): folded into CHANGELOG.md at the release, then deleted. -->

### Code nodes
- A code node can now be written as one `node({...})` module: its name, a short description, its inputs and outputs (each with its own id), its settings and the code, all in one text. Renaming an input or output in a module keeps its wires, because a wire follows the id and not the name. Script nodes written the old way keep running as they are. <!-- 20-lib-shape -->
- Scene files can carry shared library nodes: the scene holds each library module it uses once, with a fingerprint of its text, and every node made from it pins that fingerprint. A node whose module is missing, changed or unreadable does not run and its card says why; it is never swapped for something else without telling you. Nothing in the app creates library nodes yet: the standard library and its palette arrive with the next changes. <!-- 20-lib-shape -->
- Working together: the library modules of a scene travel with the scene, and someone who joins later gets the same module text as everyone else. <!-- 20-lib-shape -->

### Agents and the connected AI
- `create_flow_nodes` and `update_flow_nodes` take a `node({...})` module in `code`, with `params` (by name) and `values` (by socket id). An agent that renames a socket in the module keeps the wires on it. No new tool. <!-- 20-lib-shape -->

### Tests and tooling
- Library modules the app knows by fingerprint can run natively instead of in the script sandbox, checked against the sandbox result for the same text (the table is empty until the standard library lands). Text that comes from a scene file is never run in the page itself. New suites: node-library (two people, save and reopen), agent-node-module (through the agent package). <!-- 20-lib-shape -->
