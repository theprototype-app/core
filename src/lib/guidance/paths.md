# paths: guidance for agents

Rules for this topic, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## The Path object record
Files: `src/lib/path/pathCore.js:55` (`normalizePathBlock`), `src/lib/path/pathCore.js:234` (`recordFromPatrol`), `src/lib/splineTube.js:48` (`normalizeSpline`), `src/lib/splineTool.js:333` (`commitSplineEdit`), `src/lib/path/pathObject.js:30` (`stampPathObject`)
- A Path is a spline object (`userData.spline`) whose record carries a `path` block `{version, mode: loop|pingpong|once|random, speed, smooth, showInPlay, preview, seed}`.
- Optional per-point extras: the point's own `wait` / `event` / `facing`, and for the span leaving it (point k owns the span k to k+1) `speed` / `ease` / `gap`. A gap is a jump that takes zero time.
- `src/lib/path/pathCore.js` is the pure record leaf: normalize, reverse (span keys move to the span's other end), split, join, `recordFromPatrol`.
- `splineTube.normalizeSpline` keeps the extras only when the `path` block is present, so a plain spline stays byte-identical.
- Every write goes through the spline write path: `commitSplineEdit`, the `splineedit` wire message and the `spline` undo kind. Do not add a new message or a new history kind.
- Creation is the replicated `/create Path` (`customGeometryBuilders` + `stampPathObject`).
- `pathActions.js` is history-family: create, settings, point fields, reverse, split, join, convert.
- A Path is a physics sensor, never a collider.
- A Path hides in Play through `material.visible` plus a raycast no-op, never `object.visible`. Why: `object.visible` is replicated authored state.
- Suites: vitest `pathCore`; e2e `path-object` (two peers).

## Path walking is deterministic
Files: `src/lib/motion/motionCore.js:435` (`buildSchedule`), `src/lib/motion/motionCore.js:560` (`scheduleAt`), `src/lib/path/pathRuntime.js:161` (`applyPatrolOnPath`), `src/lib/path/pathRuntime.js:118` (`patrolStateOf`)
- Determinism is the netcode: `motionCore.buildSchedule(points, {closed, smooth, mode, speed, seed})` gives timed segments, and `scheduleAt(sched, t, {start, offset})` gives the pose. Nothing about a walk is sent.
- The walker's t is the shared effect clock, with pauses folded in.
- The walker's start is the node's trigger stamp minus pauseOffset, else the round start, else 0. A `once` walk with neither stands at its first point.
- Events fire on arrival stamps, which every peer derives alike.
- The runtime's event clock seeds (fires nothing) on first sight, on a clock going back, or on a jump over 5 s. Why: a reload must never replay the past.
- `applyPatrolOnPath` is what the `pathpatrol` node runs when `data.path` is set.
- Walker state is `patrolStateOf(key)` with key = nodeId|objectUuid; it carries `t/start/offset/p`. The two-peer suite proves agreement with it: the other peer recomputes the exact pose.

## The Path read API
Files: `src/lib/path/pathRuntime.js:48` (`pathOf`), `src/lib/path/pathRuntime.js:58` (`pathOfObject`), `src/lib/path/pathState.js:9` (`editingPathUuid`)
- Every reader of a path (the navigation module's Patrol included) calls `pathOf(root, uuid)` or `pathOfObject(o)` in `path/pathRuntime.js`. Never keep another list of points.
- The result is `{uuid, name, points (WORLD + extras), closed, smooth, mode, speed, seed, showInPlay, preview, schedule, period, length, poseAt(t, o), eventsBetween(a, b, o)}`, cached on the record JSON + matrixWorld.
- pathCore, pathState (editing uuid, scrub, picked points) and pathRuntime are leaves. flowRuntime imports pathRuntime, so pathRuntime may never reach history.
- Suite: vitest `pathRuntime78`.

## Legacy patrol nodes, capture and agent tools
Files: `src/lib/path/pathActions.js:222` (`convertPatrolNode`), `src/lib/path/captureAdapter.js:15` (`captureTop`), `src/lib/ai/pathTools.js:14` (`PATH_TOOL_NAMES`), `src/lib/flowRuntime.js:4266` (`onpathevent`)
- Old `pathpatrol` nodes with clicked `points` keep walking the legacy code.
- Convert (`convertPatrolNode`) makes a closed straight-line loop (ping-pong for 2 points or mode pingpong) re-centred on the waypoints' centroid. It is pose-identical, proven in `pathCore.test.js` against a verbatim copy of the old walker.
- `captureAdapter.js` maps the Path editor's Add points onto the shared capture stack: one banner, Esc pops the top capture first, and the adapter pops only its own entries.
- Agent: `create_path` (`ai/pathTools.js`); the connector reaches it as `create_shape {action: 'path'}`.
- Node `onpathevent` takes {path, event}.
- Suite: vitest `pathTools78`.
