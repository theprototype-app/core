<!-- 1.98 CHANGELOG fragment (lane 20-format-door): folded into CHANGELOG.md at the release, then deleted. -->

### Tests and tooling
- Scene files: every way a scene comes in (a file, a project, a saved session, a checkpoint) now goes through one door, and what an old save becomes is one ordered list of small upgrade steps. Nothing changes in how a scene opens or saves. A new unit test opens the 42 built-in scenes as published with 1.96 and 13 older fixtures and checks each comes out in the newest shape. <!-- 20-format-door -->
