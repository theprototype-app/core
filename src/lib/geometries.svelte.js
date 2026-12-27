import * as THREE from 'three';
import { get } from 'svelte/store';
import { toggleExpand, fixLight, peers } from '../stores/appStore.js';
import { customGeometryBuilders } from '$lib/customGeometries';
import { stampGeometryParams } from '$lib/geometryEdit';
import { propLook, restampPropLook, neonLightTail } from '$lib/arch/propGeometry.js';
import { GEOMETRY_PARAMS, boundCreateArgs } from '$lib/geometryParams';
import { paletteColorFor } from '$lib/palette';
import { loadSoft, softNow } from '$lib/softbody/softProps.js'; // cloth and ropes
import { stampFluidTank } from '$lib/sim/fluidTank.js';
import { stampFluidEmitter } from '$lib/sim/fluidEmitterObject.js';
import { stampFlowPath } from '$lib/sim/flowPathObject.js';
import { stampTextPath } from '$lib/textPathObject.js';
import { stampPathObject } from '$lib/path/pathObject.js';
import { stampPortal, stampCheckpoint } from '$lib/gameLevels/objects.js'; // 93 LP1 / LP3

// RectAreaLight renders black on Standard/Physical materials until the
// uniforms lib initializes — once per session is enough (79; lightSnapshot.js)
import { ensureRectAreaUniforms as initRectAreaUniforms } from '$lib/lightSnapshot';
import { loading } from '$lib/sceneLoader';
import { frameExact } from '$lib/recording/recordingStores.js';
import { notifyExternalMove, noteObjectPose } from '$lib/flowRuntime';
import { globalScene, objectsGroup, TControls, lockedObjects, selectedObject, selectedObjects, pokeScene } from '../stores/sceneStore.js';
// 27-A: a transform off the wire is sanitised before it reaches the scene graph
import { sanitizeTransform } from './wireValidate';
import { noteWireError } from './wireErrors';
import { stampedRows, sortLockTable, claimStamp, holderOf } from './lockTrust'; // 80a K3
import { myClaim, raceFloor } from './lockHeld';
import { sessionNow } from './sessionClock';

//Access scene Store
let scene = $state();
globalScene.subscribe(value => { scene = value });

//Access objects Store
let sceneObjects = $state();
objectsGroup.subscribe(value => { sceneObjects = value });

//Access object controls
let controls = $state();
TControls.subscribe(value => { controls = value });

//Access locked objects
let locked = $state();
lockedObjects.subscribe(value => { locked = value });

// PFX-C follow-up: the primitives that spawn DYNAMIC by default (mass 1) so
// they fall/collide/throw the moment a sim runs. Terrain and module-registered
// kinds are intentionally absent (they stay scenery).
const FUN_PRIMITIVES = [
    'Box', 'Sphere', 'Cylinder', 'Cone', 'Capsule', 'Torus', 'TorusKnot', 'Ring',
    'Circle', 'Plane', 'Dodecahedron', 'Icosahedron', 'Octahedron', 'Tetrahedron',
    'Lathe', 'Tube', 'Wedge', 'Stairs', 'Arch', 'Corner'
];

/**
 * Creates a THREE.js geometry object based on the given command string.
 * The geometry name is extracted from the command string, and the options
 * are passed as an array of strings to the geometry constructor.
 *
 * @param {string} command - The command string to parse, e.g. "/create sphere 1 2 3"
 * @param {string} uuid - The UUID to assign to the created geometry (optional)
 * @returns {string|null} The UUID of the created geometry, or null if the geometry is invalid
 */

export function createGeometry(command, uuid) {
    let geometry = command.split(' ')[1]
    geometry = geometry.charAt(0).toUpperCase() + geometry.slice(1)
    // numbers, not strings: geometry constructors that ADD parameters
    // (Torus: radius + tube*cos) would string-concatenate otherwise and
    // produce exploded meshes; missing args stay undefined for defaults
    let options = [2, 3, 4, 5].map((index) => {
        const value = parseFloat(command.split(' ')[index]);
        return Number.isNaN(value) ? undefined : value;
    });
    // the command arrives from peers too: counts and sizes in bounds before anything is built
    options = boundCreateArgs(geometry, options);
    let geometryList = ["Box","Capsule","Circle","Cone","Cylinder","Dodecahedron","Edges","Extrude","Icosahedron","Lathe","Octahedron","Plane","Polyhedron","Ring","Shape","Sphere","Tetrahedron","Torus","TorusKnot","Tube","Wireframe"]
    // 37 R3: a parametric architecture primitive maps its /create numbers to PARAMS
    // (fromArgs) and builds from them, so the variant (a door in the wall, an L stair)
    // is decided here on every peer and the params are stamped as they were built
    const archSpec = GEOMETRY_PARAMS[geometry]?.fromArgs ? GEOMETRY_PARAMS[geometry] : null;
    const archParams = archSpec?.fromArgs?.(options) ?? null;
    // `/create Cloth flag`, `/create Rope chain`: the third word is a preset
    const soft = /^(Cloth|Rope|Breakable)$/.test(geometry) ? geometry : null;
    const make = soft && softNow();
    // (a caller that needs the object at once awaits loadSoft() first)
    if (soft && !make) {
        loadSoft().then(() => createGeometry(command, uuid), () => {});
        return null;
    }
    if (make || archSpec || customGeometryBuilders[geometry] || geometryList.includes(geometry)) {
        /** @type {any} */
        let mesh;
        if (make) {
            mesh = make.softGeometry(THREE, soft, command.split(' ')[2]);
        } else if (archSpec?.build) {
            mesh = archSpec.build(archParams);
        } else if (customGeometryBuilders[geometry]) {
            // Custom builders (Stairs/Wedge/Arch/Corner/Terrain, + SDK ones) bake
            // post-construction rotateY/rotateX/translate into a PARAMETRIC geometry
            // (ExtrudeGeometry/PlaneGeometry). Their toJSON serializes only the shape +
            // options, so a SHARED (toJSON) copy rebuilds WITHOUT those transforms and
            // lands rotated/offset on peers (stairs looked rotated 90 deg). Bake into a
            // plain BufferGeometry whose toJSON carries the real vertices. The /create
            // path is deterministic regardless — this only matters for toJSON sharing.
            const built = customGeometryBuilders[geometry](options[0],options[1],options[2],options[3]);
            mesh = built?.type === 'BufferGeometry' ? built : new THREE.BufferGeometry().copy(built);
            if (built && built !== mesh) built.dispose?.();
        } else {
            mesh = new (/** @type {any} */ (THREE))[geometry+'Geometry'](options[0],options[1],options[2],options[3]);
        }
        let object = new THREE.Mesh(mesh, new THREE.MeshStandardMaterial({ roughness: 0.85 }));
        if (uuid) object.uuid = uuid
        // deterministic palette color keyed by the FINAL uuid (peers compute the
        // same color from the create message's uuid) — V-3, replaces 0x00ff00
        object.material.color.set(paletteColorFor(object.uuid));
        object.name = geometry;
        if (geometry === 'Terrain') {
            // terrain gets a distinct sage look + a flag the Sculpt menu keys off
            // (deterministic on both peers; survives toJSON + GLTF extras) — T-1
            object.material.color.set('#81b29a');
            object.material.roughness = 0.95;
            object.userData.terrain = true;
        }
        if (geometry === 'Camera' || geometry === 'CameraOrtho') {
            // 16-P5: a camera OBJECT is this marker mesh plus its settings on
            // userData.camera (rides toJSON/GLTF extras like userData.physics, so
            // replication/sessions/prefabs need nothing new). Deterministic: peers
            // run the same /create and stamp the same defaults. Kept literal here
            // rather than imported from cameraObjects.js — that module reaches
            // history, and geometries sits inside history's import subtree.
            object.name = geometry === 'CameraOrtho' ? 'Camera (ortho)' : 'Camera';
            object.material.color.set('#d8dee9');
            object.material.roughness = 0.5;
            object.material.metalness = 0.35;
            object.userData.camera = {
                kind: geometry === 'CameraOrtho' ? 'orthographic' : 'perspective',
                fov: 50,
                orthoSize: 5,
                near: 0.1,
                far: 1000,
                aspect: '16:9',
                guide: true,
                pip: true
            };
            // a viewpoint marker is not scenery you light: no shadows, no physics
            object.userData.shadow = false;
            object.castShadow = false;
        }
        if (geometry === 'SectionCut') {
            // section-cut: a SECTION CUT is this marker plus userData.sectionCut (sectionCutCore.js),
            // the camera trick: it rides toJSON / GLTF extras, so peers, saves and undo need nothing new.
            // Literal here for the same reason as the camera's (sectionCuts.js reaches history).
            object.name = 'Section cut';
            object.material.color.set('#e5484d');
            object.material.transparent = true;
            object.material.opacity = 0.25;
            object.material.depthWrite = false;
            object.material.side = THREE.DoubleSide;
            object.userData.sectionCut = { on: true, flip: false, visitors: true };
            object.userData.shadow = false;
            object.castShadow = false;
            object.receiveShadow = false;
        }
        if (geometry === 'Sprite') {
            // 64-2d: a SPRITE = an unlit, alpha-tested plane + userData.sprite (sprite2d/spriteCore.js
            // documents the block). White, so the image shows its own colours; no shadow (a quad's
            // shadow is a square). The image is the material map, set from the Inspector.
            object.material.dispose();
            /** @type {any} */ (object).material = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, side: THREE.DoubleSide, alphaTest: 0.5, forceSinglePass: true });
            object.userData.sprite = {};
            object.userData.shadow = false;
            object.castShadow = false;
        }
        // 36-sim U2b: a fluid tank = glass + userData.fluid + a compound collider
        if (geometry === 'FluidTank') stampFluidTank(object, options[0], options[1], options[2]);
        if (geometry === 'FluidEmitter') stampFluidEmitter(object); // 36-fb F23
        if (geometry === 'FlowPath') stampFlowPath(object); // 36-fb F24
        if (geometry === 'Portal') stampPortal(object); // 93 LP1
        if (geometry === 'Checkpoint') stampCheckpoint(object); // 93 LP3
        if (geometry === 'Text') stampTextPath(object, command.split(' ')[2] ?? ''); // 64-text: '' | solid | path (a word, not a number)
        if (geometry === 'Path') stampPathObject(object); // 78 F4: the Path object
        if (make) make.stampSoft(object, soft, command.split(' ')[2], THREE);
        // PFX-C follow-up: standard primitives are DYNAMIC by default (mass 1) so
        // a fresh cube falls, collides and THROWS the moment a sim runs — fun by
        // default. Explicit allow-list: Terrain + module-registered primitives
        // (buttons, playables) stay scenery. Deterministic — receivers run this
        // same builder from the replicated /create, and the stamp rides
        // userData.physics like an Inspector edit (Body: Auto reverts it).
        if (FUN_PRIMITIVES.includes(geometry)) object.userData.physics = { mode: 'dynamic', mass: 1 };
        if (archSpec) object.userData.geometryParams = { gtype: geometry, params: archParams };
        stampGeometryParams(object); // editable params survive sync (78)
        // 37 R3: walls and stairs are concave (an opening, the step profile) -> the exact mesh
        // for a static body (36 X2); a window is a slab -> its box. A door's frame collider is
        // stamped by the 33 behaviour runtime when its leaf registers (arch/archParts.js).
        if (archSpec?.colliderHint) object.userData.colliderHint = archSpec.colliderHint;
        // gaps-kits: a prop's parts carry their own colours (vertex rgba); the material is white, see-through
        // where the parts are (lab glass), a neon tube glows in its colour. Same on every peer (the /create).
        const look = archSpec ? propLook(geometry, archParams) : null;
        if (look) {
            object.material.color.set(look.color);
            object.material.vertexColors = true;
            object.material.roughness = look.roughness;
            object.material.metalness = look.metalness;
            if (look.transparent) object.material.transparent = true;
            if (look.doubleSide) object.material.side = THREE.DoubleSide;
            if (look.emissive) {
                object.material.emissive.set(look.emissive);
                object.material.emissiveIntensity = look.emissiveIntensity ?? 1;
            }
            if (!look.shadow) {
                object.userData.shadow = false;
                object.castShadow = false;
            }
            // a neon tube lights what is near it in its own colour: a child point light whose uuid comes from
            // the tube's, so every peer that runs this /create makes the same one (restampPropLook keeps it in step)
            if (look.light) {
                const glow = new THREE.PointLight(look.light, 1.5, 4, 2);
                glow.uuid = object.uuid.slice(0, -12) + neonLightTail(object.uuid);
                glow.name = 'Neon glow';
                glow.castShadow = false;
                glow.userData.neonLight = true;
                object.add(glow);
                restampPropLook(object, geometry, archParams);
            }
        }
        // 15-A3: the baked building blocks have no geometryParams to infer a
        // collider from — stamp an explicit hint (rides toJSON/GLTF extras like
        // the terrain flag) so a rename can't flip their inferred hull to a box.
        // 36 X2/A6: the concave two (arch opening, inside corner) take the EXACT mesh —
        // colliderSpec downgrades it to the hull while the block is dynamic
        if (['Wedge', 'Stairs', 'Arch', 'Corner'].includes(geometry))
            object.userData.colliderHint = geometry === 'Arch' || geometry === 'Corner' ? 'trimesh' : 'hull';
        sceneObjects.add(object);
        //Trigger reactivity for UI list of objects
        pokeScene();
        // console.log('createGeometry: ' + geometry);
        if (!uuid) controls.attach(object);
        if (!uuid) selectedObject.set(object);
        // 15-K3: the selection SET is the source of truth for the outline +
        // Ctrl+D — a fresh creation is selected, so the set must say so too
        if (!uuid) selectedObjects.set([object.uuid]);
        return object.uuid
    } else {
        console.log('Invalid geometry: ' + geometry);
        return null
    }
}

/**
 * light-add-freeze: one more light asks every lit program again, and they were made in the frame
 * that first drew it (a stop of 1 to 3 s with hair or fur). The light is in the scene at once
 * (helper, selection, undo, save, other people); only the DRAWING leaves it out (both renderers ask
 * `layers.test`) until render/lightArrival.js has made those programs beside the drawing, at most
 * 4 s. Nothing of this is in the scene data: the mask is untouched.
 * Also for a light somebody else in the session just made (commandsHandler: applyCreateObject, a `made` message).
 * @param {any} light
 */
export function holdLight(light) {
    // a scene that opens brings its lights together; a video made frame by frame waits for every frame
    if (loading() || get(frameExact)) return;
    const gate = { open: false };
    light.layers.test = function (/** @type {any} */ l) {
        return gate.open && THREE.Layers.prototype.test.call(this, l);
    };
    import('$lib/render/lightArrival.js')
        .then((m) => m.lightArrives(light, gate))
        .catch(() => {})
        .finally(() => delete light.layers.test);
}

export function createLight(command, uuid) {
    let lightType = command.split(' ')[1].toLowerCase();
    let light;
    if (lightType == 'ambient') {
        light = new THREE.AmbientLight(0xffffff, 1);
        light.name = 'Ambient';
    } else if (lightType == 'directional') {
        light = new THREE.DirectionalLight(0xffffff, 1);
        light.name = 'Directional';
    } else if (lightType == 'point') {
        light = new THREE.PointLight(0xffffff, 1);
        light.name = 'Point';
    } else if (lightType == 'spot') {
        light = new THREE.SpotLight(0xffffff, 1);
        light.name = 'Spot';
    } else if (lightType == 'hemisphere') {
        light = new THREE.HemisphereLight(0xffffff, 0xffffff, 1);
        light.name = 'Hemisphere';
        if (uuid) light.uuid = uuid
    } else if (lightType == 'rectarea') {
        // needs the uniforms lib once, or Standard/Physical materials render black
        light = new THREE.RectAreaLight(0xffffff, 2, 4, 4);
        initRectAreaUniforms(light); // 94: the tables load lazily; materials refresh when they land
        light.name = 'RectArea';
    } else {
        console.log('Invalid light: ' + light);
        return null
    }       
    if (light){
        fixLight.set(false);
        // Directional/Spot cast shadows by default (V-1); Point stays opt-in
        // (6-face cube-map cost). Deterministic: the same /light command runs
        // on every peer, so shadow flags match without extra sync.
        if (light.isDirectionalLight || light.isSpotLight) {
            light.castShadow = true;
            if (light.isDirectionalLight && light.shadow) {
                light.shadow.camera.left = -15;
                light.shadow.camera.right = 15;
                light.shadow.camera.top = 15;
                light.shadow.camera.bottom = -15;
                light.shadow.camera.far = 80;
                light.shadow.camera.updateProjectionMatrix();
            }
            if (light.shadow) {
                light.shadow.bias = -0.0002;
                light.shadow.normalBias = 0.02;
            }
        }
        if (uuid) light.uuid = uuid
        holdLight(light);
        sceneObjects.add(light);
        //Trigger reactivity for UI list of objects
        pokeScene();
        // console.log('createLight: ' + light);
        if (!uuid) controls.attach(light);
        if (!uuid) selectedObject.set(light);
        // 15-K3: the selection SET is the source of truth for the outline +
        // Ctrl+D — a fresh creation is selected, so the set must say so too
        if (!uuid) selectedObjects.set([light.uuid]);
        return light.uuid
    }
}

/**
 * @param {string} [command] @param {string} [uuid] @param {string} [groupuuid]
 * @param {any} [name] straight off the wire, and assigned as-is — narrowing it here
 *   would only mean changing a line this fix has no business touching
 * @param {string} [groupparent]
 * @param {number[]} [pos] @param {number[]} [rot] @param {number[]} [scale]
 * @param {boolean} [override] R22 round 32 — an ARRIVAL HEAL: update the group we already
 *   hold instead of leaving it as the traveller's .tpscene had it. Absent everywhere else.
 */
export function createGroup(command, uuid, groupuuid, name, groupparent, pos, rot, scale, override) {
    let group;
    // the objects group is the container, never a group a message names (it would be found by id below)
    if (uuid && uuid === sceneObjects?.uuid) {
        noteWireError('?', 'refused:group', 'names the objects group');
        return;
    }
    if (groupuuid) {
        let group = sceneObjects.getObjectByProperty('uuid', groupuuid);
        let mesh = sceneObjects.getObjectByProperty('uuid', uuid);
        if (groupuuid == 'up')
        group = mesh.parent.parent;
        toggleExpand.set(group.uuid);
        group.attach(mesh);
        if(pos && rot && scale) {
            group.position.set(pos[0], pos[1], pos[2]);
            group.rotation.set(rot[0], rot[1], rot[2]);
            group.scale.set(scale[0], scale[1], scale[2]);
        }
        //Trigger reactivity for UI list of objects
        pokeScene();
        return group.uuid
    } else {
        // R22 round 32 — A GROUP IS KEYED BY UUID TOO. This branch created a second
        // THREE.Group carrying the SAME uuid whenever the message named one we already
        // hold, with no dedupe of any kind: every re-sent `group` message (the arrival
        // re-sync is the one that made it routine) duplicated every group in the scene.
        // The LOCAL creation path is unaffected — it passes no uuid.
        const held = uuid ? sceneObjects.getObjectByProperty('uuid', uuid) : null;
        if (held) {
            if (override) {
                // the heal: name and pose, in place. guest-gap: and WHERE it sits, when the sender's parent
                // for it is one we hold (absent = the top level): somebody grouped it, or took it out of a
                // group, while we were joining. The numbers below are its pose under that parent. A parent
                // we do not hold, or one inside this very group, leaves it where it is.
                const want = groupparent ? sceneObjects.getObjectByProperty('uuid', groupparent) : sceneObjects;
                if (want && want !== held.parent && pos && rot && scale && !held.getObjectByProperty('uuid', want.uuid)) want.add(held);
                if (name) held.name = name;
                if (pos && rot && scale) {
                    held.position.set(pos[0], pos[1], pos[2]);
                    held.rotation.set(rot[0], rot[1], rot[2]);
                    held.scale.set(scale[0], scale[1], scale[2]);
                }
                pokeScene();
            }
            return held.uuid;
        }
        let group = new THREE.Group();
        // 24-E3: a bare `/group` used to leave the name UNDEFINED, and the Inspector's
        // selection branch keys on `name !== undefined` — so the very group the report
        // starts from ("/group, set its origin, type a rotation") showed an empty panel.
        // The local path names it; peers receive that name in the `group` message.
        if (command?.split(' ')[1]) group.name = command.split(' ')[1] + ' Group';
        else group.name = name ?? 'Group'
        if (uuid) group.uuid = uuid
        // a group made here (a command, never a peer's record or an opened scene) collides per part, not as
        // one box around everything in it; the stamp rides userData to peers and into saves, so a group
        // from before it keeps its one box
        if (command) group.userData.colliderHint = 'compound';
        sceneObjects.add(group);
        if(pos && rot && scale) {
            group.position.set(pos[0], pos[1], pos[2]);
            group.rotation.set(rot[0], rot[1], rot[2]);
            group.scale.set(scale[0], scale[1], scale[2]);
        }
        
        //Trigger reactivity for UI list of objects
        pokeScene();
        // console.log('createGroup: ' + group);
        if (!uuid) controls.attach(group);
        if (!uuid) selectedObject.set(group);
        // 15-K3: the selection SET is the source of truth for the outline +
        // Ctrl+D — a fresh creation is selected, so the set must say so too
        if (!uuid) selectedObjects.set([group.uuid]);
        // Attach the group to its parent, if specified
        if (groupparent) {
            let groupParent = sceneObjects.getObjectByProperty('uuid', groupparent)
            if (groupParent) groupParent.attach(group);
            else sceneObjects.attach(group);
            if(pos && rot && scale) {
                group.position.set(pos[0], pos[1], pos[2]);
                group.rotation.set(rot[0], rot[1], rot[2]);
                group.scale.set(scale[0], scale[1], scale[2]);
            }
        }
        return group.uuid
    }

}

/**
 * Protocol 2 (NET-10): the ONE way a thing just made here reaches the peers. The wire carries what was made (the
 * object as JSON, a group as its record), never the command that made it, so every peer holds the same name,
 * parameters and data whatever its own defaults are. Sent at once, in the caller's order: the lock, the pose and the
 * edits that follow find the object there. A fresh object is unedited, so `toJSON` is exact for every kind (a
 * parametric geometry rides as its parameters, a built one as its arrays). `made: true` marks it as one thing a
 * person or an agent just made (counted by the edit limit and the build pacer, like every other edit); the same
 * types without it are full state (a join, a paste, a heal) and are not counted.
 * @param {string | null | undefined} uuid the object made
 * @param {(message: any) => void} [send] the sender to use; default every peer
 * @returns {boolean} sent
 */
export function sendCreated(uuid, send) {
    const element = uuid ? sceneObjects?.getObjectByProperty('uuid', uuid) : null;
    /** @type {any} */
    const peer = get(peers);
    const out = send ?? (peer ? (/** @type {any} */ message) => peer.send(message) : null);
    if (!element || !out) return false;
    const inside = element.parent && element.parent !== sceneObjects ? element.parent.uuid : undefined;
    const pose = { pos: element.position.toArray(), rot: [element.rotation.x, element.rotation.y, element.rotation.z], scale: element.scale.toArray() };
    if (element.type === 'Group') {
        out({
            type: 'group',
            made: true,
            name: element.name,
            uuid: element.uuid,
            groupparent: inside ?? null,
            ...pose,
            ...(element.userData && Object.keys(element.userData).length ? { userData: element.userData } : {}),
            ...(element.visible === false ? { visible: false } : {})
        });
    } else {
        // a fresh object has no revision stamps yet, so the message needs no `revs`
        out({ type: 'object', made: true, element: element.toJSON(), groupuuid: inside, ...pose });
    }
    return true;
}

export function changeName(uuid, name) {
    const object = sceneObjects.getObjectByProperty('uuid', uuid);
    if(object) {
        object.name = name;
        //Trigger reactivity for UI list of objects
        pokeScene();
    }
}
   
export function moveGeometry(uuid, pos, rot, scale) {
    // `move` is the hottest replicated message there is (drag streams, physics
    // write-back, flow-animated poses). getObjectByProperty walks the whole scene
    // graph, and this walked it FOUR times per message — once to test, then once
    // per component (B5).
    const object = sceneObjects.getObjectByProperty('uuid', uuid);
    if(object) {
        // 27-A (audit M7): the BACKSTOP, not the primary gate. wireValidate refuses a
        // `move` whose components are not finite, so wire traffic never reaches here in
        // that state; this covers any caller that does not pass through the dispatcher.
        // A NON-FINITE component is worse than a malformed message — it
        // applies cleanly, poisons the object's matrix, and every consumer that measures
        // the scene afterwards (Box3 bounds, frame-to-fit, the body's next physics step)
        // reads NaN forever with nothing pointing back at the message that did it. Each
        // bad component falls back to the pose the object already has.
        const safe = sanitizeTransform(pos, rot, scale, {
            pos: object.position.toArray(),
            rot: [object.rotation.x, object.rotation.y, object.rotation.z],
            scale: object.scale.toArray()
        });
        if (!safe) return;
        if (safe.repaired) noteWireError('local', 'move-nan');
        pos = safe.pos; rot = safe.rot; scale = safe.scale;
        object.position.set(pos[0], pos[1], pos[2]);
        object.rotation.set(rot[0], rot[1], rot[2]);
        object.scale.set(scale[0], scale[1], scale[2]);
        // a peer moved it: if it is animated here, this transform is the new base
        notifyExternalMove(uuid);
        // CL-C C3: ~10Hz speed approximation feed on peers (velocity node)
        noteObjectPose(uuid, pos[0], pos[1], pos[2]);
    }
}

/**
 * 27-E (audit H7): peer avatars are INDEXED, not searched. This is the hottest receive
 * path there is — one message per remote peer per send-gate tick — and it walked the
 * WHOLE scene graph each time (`getObjectByName` is a full traverse). With 2,000 objects
 * and nine peers that is millions of node visits a second before anybody edits anything.
 * The index is a cache keyed by peer id, re-resolved whenever it misses or goes stale, so
 * an avatar that mounts later or is replaced still works with no lifecycle to maintain.
 * @type {Map<string, any>}
 */
const peerAvatars = new Map();

/** Drop one peer's cached avatar (teardown, and whenever the object leaves the scene).
 * @param {string} peerId */
export function dropPeerAvatar(peerId) {
    peerAvatars.delete(peerId);
}

/**
 * The pose THIS peer holds for another (what everyone sees as its avatar): eye, feet, and its age in ms.
 * Null before its first pose. @param {string} peerId
 * @returns {{eye: number[], feetY: number, age: number} | null}
 */
export function peerPoseOf(peerId) {
    const mesh = peerAvatars.get(peerId);
    if (!mesh || mesh.parent === null || mesh.name !== peerId) return null;
    const at = mesh.userData?.poseAt;
    if (!Number.isFinite(at)) return null;
    const feet = mesh.userData.feet;
    return { eye: [mesh.position.x, mesh.position.y, mesh.position.z], feetY: Number.isFinite(feet) ? feet : NaN, age: performance.now() - at };
}

export function moveCamera(data) {
    let peerMesh = peerAvatars.get(data.peerId);
    // stale (avatar replaced, scene cleared) or never seen: resolve once and remember
    if (!peerMesh || peerMesh.parent === null || peerMesh.name !== data.peerId) {
        peerMesh = scene.getObjectByName(data.peerId);
        if (peerMesh) peerAvatars.set(data.peerId, peerMesh);
        else peerAvatars.delete(data.peerId);
    }
    if (!peerMesh) return;
    peerMesh.position.set(data.position[0], data.position[1], data.position[2]);
    peerMesh.rotation.set(data.rotation[0], data.rotation[1], data.rotation[2]);
    // 37 R23/R22: optional presence extras — where a walking peer's feet are (its walker's floor)
    // and whether it is "knocked off" idle. Absent = not walking / awake; an older peer sends neither.
    peerMesh.userData.feet = Number.isFinite(data.feet) ? data.feet : null;
    peerMesh.userData.poseAt = performance.now(); // play-viewer-plays: how old the pose this peer holds is
    peerMesh.userData.knocked = data.knocked === 1;
}

/**
 * Locks objects for a peer, replacing that peer's previous lock set.
 * Multi-select (13) sends `uuids`; single locks keep the legacy `uuid` field.
 *
 * @param {string} uuid - primary locked object (legacy field, always present).
 * @param {string} peerId - the peer holding the lock.
 * @param {string[]=} uuids - full selection set when the peer multi-selects.
 * @param {any=} ats - 80a K3: when the peer took each of `uuids` (session clock), parallel to it.
 */
export function lockGeometry(uuid, peerId, uuids, ats) {
    const list = uuids && uuids.length ? uuids : [uuid];
    if (!sceneObjects) return;
    // 80a K3: each row keeps the moment the peer took the object (`ats`, parallel to `uuids`);
    // claimStamp keeps a stamp we stored before and will not let a new claim on a held object
    // be dated back past the race window
    const others = locked.filter((/** @type {any} */ l) => l[0] != peerId);
    /** @type {Map<string, any[]>} the other peers' rows by object (one pass, not one per row) */
    const othersOf = new Map();
    for (const l of others) {
        const rows = othersOf.get(l[1]);
        if (rows) rows.push(l);
        else othersOf.set(l[1], [l]);
    }
    /** @type {Map<string, any>} */
    const prev = new Map(locked.filter((/** @type {any} */ l) => l[0] == peerId).map((/** @type {any} */ l) => [l[1], l[2]]));
    const now = sessionNow();
    // an object that is not here YET counts too: a peer selects what it just added while our copy is still being read,
    // and a handshake's locks come before its objects. Skipped, the peer's old lock stayed and the new one was unknown.
    /** @type {Set<string>} */
    const seen = new Set();
    const wanted = stampedRows(peerId, list, uuids && uuids.length ? ats : undefined)
        .filter((/** @type {any} */ row) => typeof row[1] === 'string' && !!row[1] && !seen.has(row[1]) && !!seen.add(row[1]))
        .map((/** @type {any} */ row) => {
            const at = claimStamp({ claimed: row[2], prev: prev.get(row[1]), contested: !!holderOf(othersOf.get(row[1]) ?? [], row[1], myClaim(row[1])), now, floor: raceFloor(peerId, now) });
            return at === undefined ? [row[0], row[1]] : [row[0], row[1], at];
        });
    if (!wanted.length) return;
    // one lock SET per peer: drop the peer's previous locks, add the new ones. Rows of two peers
    // claiming one object are BOTH kept, in holder order (sortLockTable): the earlier stamp holds it,
    // and when it lets go the other claim takes over with no new message.
    locked = sortLockTable([...others, ...wanted]);
    lockedObjects.set(locked);
}
