// play-diet-195 -- FILES, NOT BYTES (build ceiling 900): the editor boots the modules below (Explorer, Sidebar, whatsNew, Chat
// import them), and /play booted them too through vrControls.js. Reached on /play only by the VR panels' lazy
// loads, each one's set of triggers differs, so scripts/boot-chunk-groups.cjs keeps them as ~22 groups of a few
// KB (+21 build files; a merge would grow a player's lazy load, which its rule refuses). Kept on both boots
// here, in vrControls.js's order, as in v1.94.1: ~38 KB gz on /play, one group with the editor's boot code.
import './vrGrip';
import './vrPalette';
import './prefabs';
import './placeDrag';
import './arTableCore';
import './vrWindowPoses';
import './primitivesCatalog';
import './proxyCarrier';
import './ai/sttCapture';
import './scatterSources';
import './perfWatchStore';
import './vr/state';
import './vr/worldStores';
import './vr/peopleRing';
import './vr/setGrab';
import './vr/dollhouseMath';
import './vr/seatMath';
import './vr/menuRegistry';
import './vr/buildRings';
import './vr/handInput';
import './vr/worldSnap';
import './tours/builtin';
import './tours/controllerArt';
