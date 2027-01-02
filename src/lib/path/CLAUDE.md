# Paths: rules

The Path object (a spline with a `path` block), its deterministic walkers and its read API.

## The record
- **A Path is a spline whose record carries a `path` block; extras survive only with that block.** `normalizeSpline` drops per-point extras otherwise, so a plain spline stays byte-identical. (`pathCore.js`: `normalizePathBlock`; `splineTube.js`)
- **Point k owns the span k to k+1.** Reverse, split and join must move span keys (`speed`, `ease`, `gap`) to the span's other end. (unit `pathCore`)
- **Every write goes through the spline write path.** `commitSplineEdit`, the `splineedit` message and the `spline` undo kind: do not add a message or a history kind. (`pathActions.js`)
- **Hide a Path in Play with `material.visible` plus a raycast no-op, never `object.visible`.** `object.visible` is replicated authored state and flow effects own it. (`pathObject.js`)
- **A Path is a physics sensor, never a collider.** (`stampPathObject`)

## Walking is deterministic
- **Send nothing about a walk.** Every peer computes the pose from `buildSchedule` and `scheduleAt` on the shared effect clock (pauses folded in), started at the node's trigger stamp. A local clock or random breaks agreement. (`motion/motionCore.js`; e2e `path-object`)
- **Fire events from arrival stamps, which every peer derives alike.**
- **The event clock seeds and fires nothing on first sight, a clock going back, or a jump over 5 s.** A reload or late join must never replay the past. (`pathRuntime.js`)
- **Converting a legacy `pathpatrol` node stays pose-identical.** `pathCore.test.js` holds a verbatim copy of the old walker; old nodes with clicked `points` keep the legacy code. (`convertPatrolNode`)

## Reading a path
- **Every reader calls `pathOf(root, uuid)` or `pathOfObject(o)`; never keep another list of points.** The navigation module's Patrol included. Points come back in world space. (unit `pathRuntime78`)
- **`pathCore`, `pathState` and `pathRuntime` stay leaves; `pathRuntime` never reaches history.** flowRuntime imports it statically. `pathActions.js` is the history-family half.
- **The capture adapter pops only its own entries.** Add points rides the shared capture stack: one banner, Esc pops the top capture first. (`captureAdapter.js`)
