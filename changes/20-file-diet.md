<!-- 2.0 CHANGELOG fragment (lane 20-file-diet): folded into CHANGELOG.md at the release, then deleted. -->

### Tests and tooling
- The built app lists 855 files instead of 874: the small lazy pieces that one panel or hook loads on demand now share one file per loader, so the 900-file build ceiling has room again. Nothing changes in what a page runs or when. <!-- 20-file-diet -->
