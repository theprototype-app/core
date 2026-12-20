// play-diet-195 -- FILES, NOT BYTES (build ceiling 900): the editor boots the modules below (Explorer, Sidebar, whatsNew, Chat
// import them), and /play booted them too through vrControls.js. Reached on /play only by lazy loads (the VR panels', and
// a few a flat player can start: agent panels, locomotion, the prefab library), each one's set of triggers differs, so
// scripts/boot-chunk-groups.cjs keeps them as ~22 groups of a few KB (+21-25 build files; a merge would grow a player's
// lazy load, which its rule refuses). Kept on both boots here, in vrControls.js's order, as in v1.94.1: ~30 KB gz on
// /play, one group with the editor's boot code.
// artable-play-entry (1.96): vr-bootkeep-shrink (#977) had dropped this file for its AFTER_BOOT merge, which holds only
// while every player primes the VR controls right after boot; vr-primes-out (#973) ended that prime (a flat player
// never loads them), so the merge stopped and the build went 890 -> 915 files. Merging them as headset-only loads
// instead would make a flat player's agent / onboarding / stats loads fetch ~250 KB of VR code. Files win: this
// list is back. Drop it only with a rule that keeps the build under its ceiling (measure: TP_BOOT_CHUNKS_DUMP).
import './vrGrip';
import './vrPalette';
import '../prefabs';
import '../placeDrag';
// play-boot-room: Scene no longer boots these through terrainSculpt / scatterEdit; each has lazy users of its own (an AI tool,
// a debug hook, the mesh editors), so off the boot each would be a build file of its own: they stay here (~3.5 KB gz)
import '../meshCommit';
import '../terrainPaint';
import '../scatterEditCore';
import '../arTableCore';
import './vrWindowPoses';
import '../primitivesCatalog';
import '../proxyCarrier';
import '../ai/sttCapture';
import '../scatterSources';
import '../perfWatchStore';
import './state';
import './worldStores';
import './peopleRing';
import './setGrab';
import './dollhouseMath';
import './seatMath';
import './menuRegistry';
import './buildRings';
import './handInput';
import './worldSnap';
import '../tours/builtin';
import '../tours/controllerArt';
