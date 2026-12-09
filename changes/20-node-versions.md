<!-- 2.0 CHANGELOG fragment (lane 20-node-versions, C1: NODE-04 = FORM-04, 05, 16, 23): folded into CHANGELOG.md at the release, then deleted. -->

### Nodes
- Every node type now has its own version. When a node type changes, a scene made before the change is brought up to date once, as it opens, and is then saved in the new shape; it behaves as it did before. A node made with a newer version of the app than the one you are running is left exactly as it is. <!-- 20-node-versions -->
- Old scenes: On Impact, On Enter, On Exit, Object Selector and Proximity nodes saved before their newer settings existed now get the old behaviour written into the node as an ordinary setting when the scene opens, and a Switcher saved with a single shape gets its list of shapes with the same one picked. Nothing changes in what they do. <!-- 20-node-versions -->
- Custom nodes keep a version on their definition, and it stays through edits in the node designer and through save and reopen. <!-- 20-node-versions -->

### Modules
- A module's node types can carry a version and upgrade steps (`v` and `upgrade` on a node group item or a shipped definition). The steps run once when the module loads and when an older scene opens later. A version above 1 without a step for every lower version is refused with a line in the console and counts as version 1. <!-- 20-node-versions -->

### Agents and the connected AI
- `inspect_runtime` says when a node was made with a newer version of its type, so an agent leaves its settings alone. The five old defaults are ordinary defaults in `describe_node_types`. No new tool. <!-- 20-node-versions -->

### Tests and tooling
- The node registry check holds the version table against the definitions, and every upgrade step has a before and after case. node-file-minor3 opens old-shape nodes and a 1.22 example file; agent-runtime reads the newer-version note through the agent package. <!-- 20-node-versions -->
