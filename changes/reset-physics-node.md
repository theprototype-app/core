
- **Reset Physics**, a new node in the Flow editor: every physics object goes back to where it started, at rest, while Play goes on. Wire it to a Reset button or to On Restart. Spawned copies go too, so a Spawn on the same trigger deals new ones; with "target" it moves one object only.
- **A connected AI can use it** through `create_flow_nodes` (type `resetphysics`), like any other node.
