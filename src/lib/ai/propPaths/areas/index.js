// Roadmap 107 part 2 I1 — THE AREA TABLE. One import per area file; the order is the describe answer's order
// (the Inspector's top to bottom). 107b-props: object … script. 107b-scene adds its lines below (scene, camera,
// joint); a merge of the two is a union of lines.
import './object.js';
import './light.js';
import './physics.js';
import './decal.js';
import './tags.js';
import './variants.js'; // 102b-embed row 16: material variants (Free)
import './layer.js';
import './script.js';
import './face.js'; // a model's shape keys, held
// 107b-scene: the reserved targets "scene" (areas world + play) and "joint:<id>" (joint), a camera object's lens
// (camera) and the joints touching an object (joints, read-only pointers)
import './scene.js';
import './camera.js';
import './sectionCut.js'; // section-cut: a section cut's on / flip / visitors
import './soft.js'; // cloth and ropes
import './breakable.js';
import './visitorClick.js'; // what visitors of the game may click
import './surface.js'; // world sounds: what it sounds like
import './joint.js';
