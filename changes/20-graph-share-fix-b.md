<!-- 2.0 CHANGELOG fragment (lane 20-graph-share-fix): folded into CHANGELOG.md at the release, then deleted. -->

### Working together
- Opening a scene privately holds its content from the moment the load starts, so a request that arrives while it loads gets the same answer as one that arrives after. <!-- 20-graph-share-fix -->

### Scene files
- A 1.x file's custom node definitions keep the limits they had when they load into code nodes: 200 definitions, 64 KB of code each, 32 controls, 64 options of 80 characters. <!-- 20-graph-share-fix -->
