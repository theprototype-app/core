// @ts-nocheck
// How long a piece of work took, for limits that must hold on a busy machine: the smaller of the wall clock and the
// processor time of this thread (a wall clock also counts the slices the thread waited for while other runs had the cores).
export function stopwatch() {
	const t = performance.now(), cpu = process.threadCpuUsage?.();
	return () => {
		const ms = performance.now() - t;
		if (!cpu) return ms;
		const used = process.threadCpuUsage(cpu);
		return Math.min(ms, (used.user + used.system) / 1000);
	};
}
