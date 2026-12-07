// Roadmap 99 K4: the mesh operators on the kernel — a LAZY chunk (faceEdit sits in both boot graphs,
// so it reaches this only through `session.ops`, loaded when an edit session opens). Pattern page:
// ~/.code/lanes-30/after-99/99-ops-a/PATTERN.md.
export {
	OP_WELD,
	buildView,
	opMeshFromArrays,
	opOutput,
	opPartition,
	opTriangles,
	idChannels,
	isolateTriangles,
	cloneOpMesh,
	authoredFaces,
	beginOp
} from './opMesh.js';
export {
	extrudeRegion,
	insetRegion,
	moveRegion,
	extrudeIndividual,
	insetExtended,
	regionHasBorder,
	averagedNormal,
	triangleComponents
} from './extrude.js';
export { plainAttribute } from '../meshKernel/geometry.js';
export { fromSoup, toSoup, opMeshFromGeometry } from './soup.js';
export { insetFraction, bevelRegion, bevelVertices, bevelEdges } from './bevel.js';
export { loopCutRegion, loopCutRails, loopCutStops, connectVerticesRegion } from './cut.js';
export { knifeCut } from './knife.js';
export { cellMap } from './rebuild.js';
// 99-ops-b family 4
export { bridgeRegions, fillHole, solidifyRegion, boundaryLoopOf, edgesOfKeys, keyOfPos } from './bridgeFill.js';
// 99-ops-b family 5
export {
	verticesOfKeys,
	trianglesTouching,
	trianglesOnSides,
	deleteTriangles,
	mergeByDistance,
	dissolveEdges,
	dissolveVertices,
	// 110-mesh-kernel-fixes: edge delete and dissolve on whole faces
	facesOnSides,
	dissolveEdgeRegions
} from './dissolve.js';
// 99-ops-b family 6
export { subdivideUnits, subdivideLevels, subdivideEdges, symmetrize } from './subdivide.js';
// 99 K8 (99-newops): Catmull-Clark in the editor, bisect, shortest-path select — the kernel's cores on the op mesh
export { smoothSubdivide } from './smooth.js';
export { pathSelect } from './select.js';
export { bisectRegion } from './bisectOp.js';
// 110-mesh-words: the edge bevel of a chain (picked edges that share vertices)
export { bevelEdgeChains } from './chainBevel.js';
// fw-mesh-features: the subdivision surface view rides this lazy chunk (subdivProp.loadSubdivView)
export * as subdivView from '../subdivView.js';
// fw-mesh-features stage 3: edge marks, select by mark, derived helpers, mesh health + Repair
export {
	markEdges,
	markedEdgeKeys,
	markCounts,
	meshHealth,
	healthSentence,
	repairMesh,
	repairSentence,
	orientFaces,
	sharpFromAngle,
	seamsFromIslands,
	creaseFromSharp
} from './marks.js';
