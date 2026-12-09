<!-- 2.0 CHANGELOG fragment (lane 20-scene-steps, C2: FORM-11, 12, 14, 15): folded into CHANGELOG.md at the release, then deleted. -->

### Scenes and files
- Four old ways a scene could say something are now brought up to date once, as the scene opens, and the scene is then saved in the new shape. It looks and plays as it did before. <!-- 20-scene-steps -->
- Spot lights: a spot light from a very old scene that still kept an aim point now aims by its rotation, at the same place. <!-- 20-scene-steps -->
- Animations: an animation from before clips existed (one movement and one easing per channel) becomes a clip with two keys per channel and plays the same. <!-- 20-scene-steps -->
- Walking in Play: a scene now always says whether "Walk with gravity, jumps and steps" is on. A scene saved before 1.96 opens with it off, as it always played, and the switch in Configure Scene shows that. New scenes start with it on. <!-- 20-scene-steps -->
- Colliders: a Wedge, Stairs, Arch or Corner from an old scene keeps its collider when you rename it. Before, the collider of such a block was told from its name, so a rename could change how it collides. <!-- 20-scene-steps -->
- A scene saved by this version still opens in 1.96 to 1.99 with the same lights, animations, Play and colliders. <!-- 20-scene-steps -->

### Agents and the connected AI
- The scene setting `play.walker` (`list_scene` to read it, `update_objects` on `scene` to set it) is a plain true or false both ways: off is `false`, where it used to be a missing value. No new tool. <!-- 20-scene-steps -->

### Tests and tooling
- Each of the four steps has a small scene file and a before and after test, and all four files are in the save corpus. Suite scene-steps opens them in the app and has an older release open what this version saves. <!-- 20-scene-steps -->
