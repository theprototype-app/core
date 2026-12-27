// A built walker (gaitRuntime.js) puts a foot down: whoever wants to know (the world sounds) leaves a function here. A leaf, so
// neither side loads the other.
/** @type {{hear: ((root: any, at: {x: number, y: number, z: number}, on: any, speed: number, legs: number) => void) | null, seen: Map<string, number>}} seen = when each walker last did, ms */
export const gaitPlants = { hear: null, seen: new Map() };
