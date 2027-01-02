// diet-2110 -- WHAT EVERY PLAYER'S START FETCHES ANYWAY. The module SDK loads addObjects and the VR sleeve module loads
// vrSleeve as /play starts; they need the first two. The others are small and wanted by everyday loads there (play
// statistics, hover input, arrays). On /play's boot they cost no extra file and no second trip. The editor boots them too.
// The rest of what this list used to hold is PLAY_LATER in scripts/boot-chunk-groups.cjs: a player fetches that when a load
// needs it. Before adding a line here or there, run scripts/boot-frame.cjs: it counts what the start really downloads.
import '../primitivesCatalog';
import '../prefabs';
import '../proxyCarrier';
import '../onboarding/funnel';
import './bindings';
