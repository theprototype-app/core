<!-- 2.0 CHANGELOG fragment (lane 20-lib-agent, LIB-05): folded into CHANGELOG.md at the release, then deleted. -->

### Agents and the connected AI
- Agents look in the library first. `describe_node_types {search}` answers with the library node when a built-in type has one: a search for "math", "compare", "gate", "select", "map range" or "random" gives `std/math`, `std/compare`, `std/gate`, `std/select`, `std/maprange` or `std/random`, and no longer the old type beside it. <!-- 20-lib-agent -->
- `describe_node_types` with no arguments lists the library ids next to the groups, with one rule: search, place the library node, and write a node of your own only when nothing fits. The card of an old Math, Compare, Gate, Select, Map Range or Random type names its library form in `library_form`. <!-- 20-lib-agent -->
- `create_flow_nodes` reads a library id as a type in graph lines too: `m = std/math {params: {op: "mul"}, values: {b: 2}}`. <!-- 20-lib-agent -->
- A library node also takes its settings the short way (`{op: "mul", b: 2}`). A key that is neither a setting nor an input is refused with the real names, never dropped. <!-- 20-lib-agent -->
- A third input on a library Math or Gate node (c to h), and a third or fourth slot on Select, join in as soon as the same call gives them a value or a wire. <!-- 20-lib-agent -->
- New recipe `library-value` (`describe_node_types {recipe: "library-value"}`): a number or a yes / no worked out of other values, built from library nodes. <!-- 20-lib-agent -->
- The tool descriptions, the connector's short listing and the in-app assistant's guidance all say "library first". No new tool. <!-- 20-lib-agent -->

### Tests and tooling
- New suite agent-std-library: the six standard library nodes found, placed, wired and run through the agent package, each beside the built-in it stands for. <!-- 20-lib-agent -->
