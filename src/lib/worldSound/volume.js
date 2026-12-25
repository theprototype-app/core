// WORLD SOUNDS: "Steps and hits" volume, 0..1, this device only (Settings, Interface, Sound). A leaf.
import { writable } from 'svelte/store';
import { safeStorage } from '../safeStorage';

const KEY = 'game:worldSoundVolume';
const stored = safeStorage.getItem(KEY);
const n = stored === null ? NaN : Number(stored);
export const worldSoundVolume = writable(Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0.7);
worldSoundVolume.subscribe((v) => safeStorage.setItem(KEY, String(v)));
