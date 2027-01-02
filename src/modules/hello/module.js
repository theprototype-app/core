// Reference module: adds a "Wave" animation node to the flow editor.
// Connect Wave -> Object Selector and the object rocks side to side on
// every peer (deterministic effect: node data + synced time, no messages).

export default {
	id: 'hello',
	name: 'Hello Wave',
	version: '1.0.0',
	description: 'Reference module: a Wave animation node that rocks objects.',
	sdk: 2,
	// The module's nodes. Core reads this list before register() runs; the api object has no node calls.
	provides: {
		nodes: [
			{
				type: 'wave',
				group: 'Modules',
				label: 'Wave (hello)',
				def: {
					doc: 'Rocks the connected object side to side.',
					params: { amplitude: 0.4, speed: 2 },
					controls: [
						{ key: 'amplitude', kind: 'range', min: 0, max: 1.5, step: 0.05 },
						{ key: 'speed', kind: 'range', min: 0.2, max: 10, step: 0.1 }
					],
					/** @param {Record<string, any>} _inputs @param {Record<string, any>} params @param {{object: import('three').Object3D, base: {pos: number[], rot: number[], scale: number[]}, time: number}} ctx */
					run(_inputs, params, { object, base, time }) {
						const amplitude = params.amplitude ?? 0.4;
						const speed = params.speed ?? 2;
						object.rotation.z = base.rot[2] + Math.sin(time * speed) * amplitude;
					}
				}
			},
			// The worked example of a CODE-EDITABLE node: `run` is text, so the Node Designer opens it and a
			// person can tweak the formula. It ships as a regular custom node with the id mod-hello-bobble;
			// a person's edits persist.
			{
				type: 'bobble',
				label: 'Bobble (hello)',
				def: {
					controls: [
						{ key: 'height', kind: 'range', min: 0, max: 2, step: 0.05 },
						{ key: 'speed', kind: 'range', min: 0.2, max: 10, step: 0.1 }
					],
					run:
						'// editable module node: bobs the object up and down\n' +
						'const height = data.height ?? 0.5;\n' +
						'const speed = data.speed ?? 3;\n' +
						'object.position.y = base.pos[1] + Math.abs(Math.sin(time * speed)) * height;\n'
				}
			}
		]
	}
};
