### AI build tools: terrain levels, builds that stand as one, clearer answers

- **terrain**: a flatten takes `level`, a world height (or "first", the first pad's height in the call), so pads along a track are one height; the pad's inner half is flat. A bowl's `rim` (0 to 40 m) raises its wall above the floor, also on flat ground.
- **create_objects** `groups[].snap: "floor"`: the whole group stands on what is under it by its lowest part, so raised parts (a banner on pillars) keep their height.
- A group made at world 0 around parts built elsewhere turns and scales about its parts' bottom-centre, and `lookAt` looks from there, instead of swinging round the world origin.
- **create_flow_nodes**: a library node's row says what it took (its params, the values given, its inputs).
- The pickup recipe no longer asks for a sensor (the pickups kit takes a coin on touch by itself), so it needs no Physics tools switch.
- On the local agent bridge, `play` and `show` (a person's own tools) answer with what the agent page has instead: `playtest` and `screenshot` views.
