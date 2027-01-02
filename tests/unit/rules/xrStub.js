// @ts-nocheck: stands in for a package that has no node build
// stands in for the headset library, which has no build for node
import { writable } from 'svelte/store';
export const isPresenting = writable(false);
export const xr = writable(null);
export const session = writable(null);
export const useXR = () => ({ isPresenting, session });
export const useController = () => writable(null);
export const useHand = () => writable(null);
export const toggleXRSession = async () => {};
export const getXRSupportState = async () => 'unsupported';
