<!-- 2.0 CHANGELOG fragment (lane 20-lib-palette, LIB-03): folded into CHANGELOG.md at the release, then deleted. -->

### Node editor
- The palette on the left of the Node editor now lists library nodes beside the built-in ones, each under its family. A library node shows its name and version; hover it for what it does and its inputs and outputs. Drag it in or tap it, like any other node. <!-- 20-lib-palette -->
- Searching the palette is smarter: type a few words and the best matches come first, by name, then by kind, by an input or output, and by the description. Library nodes are in the same results. <!-- 20-lib-palette -->
- Adding a library node puts a copy of its code into the scene, so the scene keeps working offline, for everyone in the session, and on a later version of the app. <!-- 20-lib-palette -->
- When the app has a newer version of a library node than your scene uses, the palette says so ("1.0.0 here, 1.1.0 available") with an Update button. Nothing updates on its own. Update moves every node of that kind in the scene in one step, keeps your settings and wires, shows for everyone, and one Undo brings the old version back. <!-- 20-lib-palette -->
- The right-click "Add" menu in the Node editor has a Library group with the same nodes. <!-- 20-lib-palette -->

### Agents and the connected AI
- `describe_node_types` takes `search`: the best matches over the built-in types and the library nodes, by name, description, family or socket. A library result carries its sockets, its settings and how to place it. <!-- 20-lib-palette -->
- `create_flow_nodes` places a library node by its id as the type, for example `{ type: "std/math", data: { params: {...}, values: {...} } }`. <!-- 20-lib-palette -->
- `update_flow_nodes` takes `library_update` (`{}` for the whole scene, `{ lib }` for one kind, `{ ids }` for named nodes): it moves library nodes to the newest version the app has, as one undo step. It only happens when asked. No new tool. <!-- 20-lib-palette -->

### Tests and tooling
- A library node can describe how its settings change between versions (`upgrade`: rename, drop, set), as plain data that is read and never run. New suites: node-palette (two people), agent-node-library (through the agent package). <!-- 20-lib-palette -->
