<script lang="ts">
	// ai-marks: the drawings review notes carry (noteMarks.js): arrows, rings and paths among the objects, in the 3D
	// view itself, so they show on a phone and in a headset alike. A drawing is seen with its note: everyone in the
	// session, hidden with the pins (the local Pins switch, the Open / Resolved filter), gone with the note. Never in
	// Play, Interact, a clean recording, a studio isolate or the play app (its visitor filter). This group lives at the
	// scene root beside the note pins, never in objectsGroup, so no export, sync or save ever sees its meshes.
	//
	// Points are in the note owner's frame. The group follows the owner's position and turn, NOT its scale (a tube on a
	// scaled object would be fat or thin); the points are scaled instead, and the meshes are rebuilt when it changes.
	// Two passes like the pins: a dim ghost with no depth test (a mark behind a wall still reads), a solid one on top.
	import * as THREE from 'three'
	import { T, useTask } from '@threlte/core'
	import { annotations, notePinFilter, noteStatusFilter, showNotePins, annotationOwner, DEFAULT_NOTE_COLOR } from '$lib/annotationsHandler'
	import { matchesNoteFilter } from '$lib/noteReplies'
	import { isLocked, editorMode } from '../stores/sceneStore'
	import { recordingClean, markHelper } from '$lib/helperLayer'
	import { studioIsolating } from '$lib/avatars/avatarState'
	import { safeStorage } from '$lib/safeStorage'

	const TUBE_R = 0.025
	const HEAD_R = 0.08
	const HEAD_LEN = 0.22
	const GHOST_OPACITY = 0.28
	const SOLID_OPACITY = 0.95
	const GHOST_ORDER = 860
	const SOLID_ORDER = 861

	// the helper layer: no camera snapshot, clean view or play camera draws it (water skips it by name too)
	const root = markHelper(new THREE.Group())
	root.name = 'note-marks'
	/** at most this many marked notes are drawn (the newest): a hostile save or peer cannot stack thousands */
	const DRAWN_MAX = 64
	/** a scaling owner rebuilds its drawing at most this often */
	const REBUILD_MS = 250

	type Entry = { group: THREE.Group; sig: any; scale: THREE.Vector3; meshes: THREE.Mesh[]; at: number }
	const entries = new Map<string, Entry>()

	const pos = new THREE.Vector3()
	const quat = new THREE.Quaternion()
	const scl = new THREE.Vector3()
	const one = new THREE.Vector3(1, 1, 1)
	const parentInv = new THREE.Matrix4()
	const up = new THREE.Vector3(0, 1, 0)

	const playing = $derived($isLocked || $editorMode === 'interact' || $recordingClean || $studioIsolating)
	// the play app pins only visitor notes (notePinFilter): it draws no marks at all
	const shown = $derived(
		$showNotePins && !playing && !$notePinFilter
			? $annotations.filter((a: any) => Array.isArray(a.marks) && a.marks.length && ($noteStatusFilter === 'all' || matchesNoteFilter($noteStatusFilter)(a))).slice(-DRAWN_MAX)
			: []
	)

	function dispose(e: Entry) {
		for (const m of e.meshes) {
			m.geometry.dispose()
			;(m.material as THREE.Material).dispose()
		}
		root.remove(e.group)
	}

	/** the strokes of one mark as geometries, in the scaled owner frame */
	function geometriesOf(mark: any, s: THREE.Vector3): THREE.BufferGeometry[] {
		const pts = mark.points.map((p: number[]) => new THREE.Vector3(p[0] * s.x, p[1] * s.y, p[2] * s.z))
		const out: THREE.BufferGeometry[] = []
		if (mark.kind === 'ring') {
			const r = mark.r * Math.max(1e-3, (Math.abs(s.x) + Math.abs(s.z)) / 2)
			const g = new THREE.TorusGeometry(r, TUBE_R, 8, Math.min(128, Math.max(32, Math.round(r * 24))))
			g.rotateX(Math.PI / 2)
			g.translate(pts[0].x, pts[0].y, pts[0].z)
			out.push(g)
			return out
		}
		const head = mark.kind === 'arrow' || mark.head === true
		const last = pts[pts.length - 1]
		const prev = pts[pts.length - 2]
		const dir = new THREE.Vector3().subVectors(last, prev)
		const segLen = dir.length()
		dir.normalize()
		// the line stops where the head starts, so the head's tip is the last point
		const cut = head ? Math.min(HEAD_LEN, segLen * 0.6) : 0
		const end = last.clone().addScaledVector(dir, -cut)
		const line = [...pts.slice(0, -1), end]
		const path = new THREE.CurvePath<THREE.Vector3>()
		for (let i = 1; i < line.length; i++) if (line[i].distanceTo(line[i - 1]) > 1e-4) path.add(new THREE.LineCurve3(line[i - 1], line[i]))
		if (path.curves.length) out.push(new THREE.TubeGeometry(path, Math.min(256, path.curves.length * 4), TUBE_R, 6, false))
		if (head && cut > 0) {
			const cone = new THREE.ConeGeometry(Math.min(HEAD_R, cut * 0.4), cut, 12)
			cone.translate(0, cut / 2, 0)
			cone.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, dir))
			cone.translate(end.x, end.y, end.z)
			out.push(cone)
		}
		return out
	}

	function build(note: any, s: THREE.Vector3): Entry {
		const group = new THREE.Group()
		group.name = 'note-marks-' + note.id
		group.matrixAutoUpdate = false
		const color = new THREE.Color(note.color || DEFAULT_NOTE_COLOR)
		const meshes: THREE.Mesh[] = []
		for (const mark of note.marks) {
			for (const g of geometriesOf(mark, s)) {
				const ghost = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: GHOST_OPACITY, depthTest: false, depthWrite: false }))
				ghost.renderOrder = GHOST_ORDER
				const solid = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: SOLID_OPACITY }))
				solid.renderOrder = SOLID_ORDER
				// no raycast: a drawing never takes a click meant for the object under it
				ghost.raycast = solid.raycast = () => {}
				group.add(ghost, solid)
				meshes.push(ghost, solid)
			}
		}
		markHelper(group)
		root.add(group)
		return { group, sig: note.marks, scale: s.clone(), meshes, at: performance.now() }
	}

	useTask(() => {
		const wanted = new Set<string>()
		root.updateMatrixWorld()
		parentInv.copy(root.matrixWorld).invert()
		for (const note of shown as any[]) {
			const owner: any = annotationOwner(note.objectUuid)
			if (!owner) continue
			wanted.add(note.id)
			owner.updateWorldMatrix(true, false)
			owner.matrixWorld.decompose(pos, quat, scl)
			// a note write is a new normalised object, so its marks array is new too: identity is the change signal
			let e = entries.get(note.id)
			const rescaled = !!e && e.scale.distanceTo(scl) > 1e-3 * Math.max(1, scl.length()) && performance.now() - e.at > REBUILD_MS
			if (e && (e.sig !== note.marks || e.group.userData.color !== note.color || rescaled)) {
				dispose(e)
				e = undefined
			}
			if (!e) {
				e = build(note, scl)
				e.group.userData.color = note.color
				entries.set(note.id, e)
			}
			e.group.matrix.compose(pos, quat, one).premultiply(parentInv)
			e.group.matrixWorldNeedsUpdate = true
		}
		for (const [id, e] of entries) {
			if (wanted.has(id)) continue
			dispose(e)
			entries.delete(id)
		}
	})

	// the suites' view (debugStores): how many drawings and meshes are up
	if (typeof localStorage !== 'undefined' && safeStorage.getItem('debugStores')) (window as any).__noteMarks = () => ({ notes: entries.size, meshes: [...entries.values()].reduce((n, e) => n + e.meshes.length, 0), visible: root.visible })
</script>

<T is={root} />
