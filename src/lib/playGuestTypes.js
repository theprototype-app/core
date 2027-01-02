// The message types a play guest may send for a second look (playGuestGate.js). A leaf of its own so the
// thin boot part (playGuest.js) can check a type without the gate's verdict tables (boot-diet-190-fix).
import { wireSet } from './wire/registry.js';

export const PLAY_GUEST_TYPES = wireSet('playGuest');
