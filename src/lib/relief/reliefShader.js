// DEEP RELIEF IN THREE'S OWN PHYSICAL SHADER (a lazy chunk: reliefRuntime.js). A height map (three's bumpMap, white =
// high) is walked along the view ray, so a flat face shows stones that stand out, hide each other and shade each other.
// Everything sits in the ShaderChunks under `#ifdef TP_RELIEF`: only a marked material runs it, and it composes with
// whatever else uses onBeforeCompile (terrain paint, shader graphs, deformers, bakes) with no material clone.
//
// ONE SHIFT, IN SCREEN PIXELS. The walk ends at a point on the surface plane; `tpRelAB` says how many pixels right and
// up that point lies. Any texture coordinate is linear over the plane, so uv + dFdx(uv) * a + dFdy(uv) * b is its value
// there, whatever that map's tiling, rotation or UV set. The maps are read with the ORIGINAL derivatives: the shift
// jumps where one stone hides another, and implicit derivatives would draw a line of blurred pixels along every edge.
//
// Depth is in metres (bumpScale), measured down from the mesh's surface, so nothing ever stands outside the mesh.
import * as THREE from 'three';
import { RELIEF_LEVELS, RELIEF_DEEPEST } from './reliefGate.js';

const PARS = /* glsl */ `
#if defined( TP_RELIEF ) && defined( USE_BUMPMAP )
#define TP_RELIEF_ON
#define TP_RELIEF_DEEPEST ${RELIEF_DEEPEST.toFixed(3)}
vec2 tpRelAB = vec2( 0.0 ); // the shift, in screen pixels
vec3 tpRelN = vec3( 0.0, 0.0, 1.0 );
vec3 tpRelA, tpRelB; // plane vector -> screen pixels
vec2 tpRelUv, tpRelDx, tpRelDy;
float tpRelLod = 0.0;
float tpRelDeep = 0.0; // the depth drawn here (m), 0 = flat
float tpRelBump = 0.0; // the depth its slopes are shaded with (m), 0 = leave them to three's bump
float tpRelH = 1.0; // the height found (0 to 1)
int tpRelLit = 0;
#undef tpTex
#define tpTex( s, uv ) textureGrad( s, ( uv ) + dFdx( uv ) * tpRelAB.x + dFdy( uv ) * tpRelAB.y, dFdx( uv ), dFdy( uv ) )
float tpRelWater = 0.0; // rain stands up to here (0 to 1): the walk ends on it, so its surface is flat and hides the ground
float tpRelAt( vec2 uv ) { return max( textureLod( bumpMap, uv, tpRelLod ).x, tpRelWater ); }
#ifdef TP_WET
// how high the water stands (weather/wetShader.js has the numbers): level ground under the open sky, dry near a fire
float tpRelPool( vec3 P ) {
	vec3 p = ( P - viewMatrix[3].xyz ) * mat3( viewMatrix ), n = normalize( tpRelN * mat3( viewMatrix ) );
	float stand = tpWet[0].y * smoothstep( 0.93, 0.985, n.y );
	#ifdef TP_WET_OWN
		stand *= woOwn.y;
	#endif
	if ( stand > 0.0 ) stand *= tpWetOpen( p, n );
	for ( int i = 0; i < 4; i ++ ) {
		float force = tpWet[7][i];
		if ( force == 0.0 || n.y < 0.93 ) continue;
		float reach = abs( force ) * ( 1.0 - smoothstep( 0.55, 1.0, distance( p, tpWet[3 + i].xyz ) / tpWet[3 + i].w ) );
		stand = force < 0.0 ? stand * ( 1.0 - reach ) : max( stand, reach * 0.6 );
	}
	// a yard is not level: deeper here, shallower there, over metres
	// (the gaps are narrow, so the first water rises fast; the tallest stones stay out)
	return stand > 0.0 ? ( 1.0 - exp( - 2.4 * stand ) ) * ( 0.7 + 0.3 * tpWetNoise( vec3( p.x * 0.45, 3.0, p.z * 0.45 ) ) ) : 0.0;
}
#endif
vec2 tpRelShift( vec3 d ) { return vec2( dot( tpRelA, d ), dot( tpRelB, d ) ); }

void tpRelief( vec3 P ) {
	vec3 px = dFdx( P ), py = dFdy( P );
	vec3 flatN = cross( px, py );
	tpRelDx = dFdx( vBumpMapUv );
	tpRelDy = dFdy( vBumpMapUv );
	tpRelUv = vBumpMapUv;
	#ifdef FLAT_SHADED
		vec3 n = flatN;
	#else
		vec3 n = vNormal * ( gl_FrontFacing ? 1.0 : - 1.0 );
	#endif
	float nn = dot( flatN, flatN );
	if ( nn < 1e-24 || dot( n, n ) < 1e-12 ) return;
	tpRelN = normalize( n );
	flatN *= inversesqrt( nn );
	vec3 ra = cross( py, flatN ), rb = cross( flatN, px );
	tpRelA = ra / dot( px, ra );
	tpRelB = rb / dot( py, rb );

	vec2 size = vec2( textureSize( bumpMap, 0 ) );
	tpRelLod = max( 0.0, 0.5 * log2( max( dot( tpRelDx * size, tpRelDx * size ), dot( tpRelDy * size, tpRelDy * size ) ) ) - 0.5 );
	#ifdef TP_RELIEF_LITE
		tpRelBump = bumpScale; // also where the walk has faded out: three's bump would read three more times
	#endif

	bool ortho = isOrthographic;
	vec3 eye = ortho ? vec3( 0.0, 0.0, 1.0 ) : normalize( - P );
	float facing = max( dot( eye, tpRelN ), 0.14 ); // a ray along the surface would swim over it
	vec3 run = tpRelN - eye / facing; // along the surface, per metre down
	float deep = min( bumpScale, TP_RELIEF_DEEPEST ); // a depth from a file or another peer is walked no deeper than the app sets
	vec2 full = tpRelShift( run ) * deep;
	// below a pixel of depth there is nothing to see: the far floor costs one test
	float amount = smoothstep( 0.6, 2.5, max( length( full ), deep * max( length( tpRelA ), length( tpRelB ) ) ) );
	#if TP_RELIEF_FADE > 0
		amount *= 1.0 - smoothstep( float( TP_RELIEF_FADE ) * 0.6, float( TP_RELIEF_FADE ), length( P ) );
	#endif
	if ( amount <= 0.0 || deep <= 0.0 ) return;
	tpRelDeep = deep * amount;
	#ifdef TP_WET
		tpRelWater = tpRelPool( P );
	#endif
	#ifndef TP_RELIEF_LITE
		tpRelBump = tpRelDeep;
	#endif

	vec2 way = ( tpRelDx * full.x + tpRelDy * full.y ) * amount;
	// never more steps than there are texels on the way
	float texels = length( way * size ) * exp2( - tpRelLod );
	float n0 = clamp( min( mix( float( TP_RELIEF_FAR ), float( TP_RELIEF_NEAR ), facing ), texels + 3.0 ), 3.0, float( TP_RELIEF_FAR ) );
	float st = 1.0 / n0;
	float t = 0.0, last = 0.0;
	float h = tpRelAt( tpRelUv ), was = h;
	for ( int i = 0; i < TP_RELIEF_FAR; i ++ ) {
		if ( 1.0 - t <= h || t >= 1.0 ) break;
		last = t;
		was = h;
		t = min( t + st, 1.0 );
		h = tpRelAt( tpRelUv + way * t );
	}
	// between the last point above the surface and the first below it
	float lo = last, hi = t;
	float dLo = 1.0 - lo - was, dHi = 1.0 - hi - h;
	for ( int i = 0; i < TP_RELIEF_REFINE; i ++ ) {
		if ( hi - lo < 1e-4 ) break;
		t = mix( lo, hi, clamp( dLo / max( dLo - dHi, 1e-5 ), 0.1, 0.9 ) );
		h = tpRelAt( tpRelUv + way * t );
		float d = 1.0 - t - h;
		if ( d > 0.0 ) { lo = t; dLo = d; } else { hi = t; dHi = d; }
	}
	tpRelH = 1.0 - t;
	tpRelAB = full * amount * t;
	#ifdef TP_RELIEF_CUT
		// the texture's own 0 to 1 is the face: a ray that leaves it met no stone. A face that repeats past 1 has no edge here
		// (a pixel on the mesh's edge reads a hair past 0 or 1: it belongs to the face)
		vec2 rim = fwidth( vUv );
		if ( all( greaterThanEqual( vUv, - rim ) ) && all( lessThanEqual( vUv, 1.0 + rim ) ) ) {
			vec2 at = vUv + dFdx( vUv ) * tpRelAB.x + dFdy( vUv ) * tpRelAB.y;
			if ( any( lessThan( at, vec2( 0.0 ) ) ) || any( greaterThan( at, vec2( 1.0 ) ) ) ) discard;
		}
	#endif
}

// the slope of the relief at the point found, laid over the surface normal
vec3 tpRelNormal( vec3 n ) {
	vec2 at = tpRelUv + tpRelDx * tpRelAB.x + tpRelDy * tpRelAB.y;
	vec2 e = exp2( tpRelLod ) / vec2( textureSize( bumpMap, 0 ) );
	#ifdef TP_RELIEF_LITE
	float h0 = tpRelAt( at );
	float hu = ( tpRelAt( at + vec2( e.x, 0.0 ) ) - h0 ) / e.x;
	float hv = ( tpRelAt( at + vec2( 0.0, e.y ) ) - h0 ) / e.y;
	#else
	float hu = ( tpRelAt( at + vec2( e.x, 0.0 ) ) - tpRelAt( at - vec2( e.x, 0.0 ) ) ) / ( 2.0 * e.x );
	float hv = ( tpRelAt( at + vec2( 0.0, e.y ) ) - tpRelAt( at - vec2( 0.0, e.y ) ) ) / ( 2.0 * e.y );
	#endif
	vec3 gu = tpRelA * tpRelDx.x + tpRelB * tpRelDy.x;
	vec3 gv = tpRelA * tpRelDx.y + tpRelB * tpRelDy.y;
	return normalize( n - ( gu * hu + gv * hv ) * tpRelBump );
}

// how much of a light reaches the point found (1 = all of it)
float tpRelShadow( vec3 toLight ) {
	#if TP_RELIEF_SHADOWS > 0
		if ( tpRelDeep <= 0.0 || tpRelLit >= TP_RELIEF_LIGHTS ) return 1.0;
		tpRelLit ++;
		float up = dot( toLight, tpRelN );
		if ( up <= 0.0 ) return 0.0;
		vec3 run = toLight / max( up, 0.1 ) - tpRelN;
		vec2 ab = tpRelShift( run ) * tpRelDeep;
		vec2 way = tpRelDx * ab.x + tpRelDy * ab.y;
		vec2 from = tpRelUv + tpRelDx * tpRelAB.x + tpRelDy * tpRelAB.y;
		float room = 1.0 - tpRelH, dark = 0.0;
		if ( room < 0.01 ) return 1.0;
		for ( int i = 1; i <= TP_RELIEF_SHADOWS; i ++ ) {
			float s = ( float( i ) - 0.5 ) / float( TP_RELIEF_SHADOWS );
			s *= s * 0.5 + 0.5; // closer steps near the point
			float over = tpRelAt( from + way * room * s ) - ( tpRelH + room * s ) - 0.01;
			// a blocker far up the ray gives a soft edge, a near one a hard edge
			dark = max( dark, over * 9.0 / ( 0.25 + s ) * ( 1.0 - 0.6 * s ) );
		}
		return ( 1.0 - clamp( dark, 0.0, 1.0 ) ) * smoothstep( 0.0, 0.06, up );
	#else
		return 1.0;
	#endif
}

// a hollow sees less of the sky: this height against the mean height round it, at two sizes
float tpRelOpen() {
	if ( tpRelDeep <= 0.0 ) return 1.0;
	#ifdef TP_RELIEF_LITE
	// no reads: against the middle height, over the width of a stone
	float metres = 1.0 / max( length( tpRelA * tpRelDx.x + tpRelB * tpRelDy.x ), 1e-6 );
	return 1.0 / ( 1.0 + 1.3 * max( 0.0, 0.7 - tpRelH ) * tpRelDeep / ( metres * 0.05 ) );
	#else
	vec2 at = tpRelUv + tpRelDx * tpRelAB.x + tpRelDy * tpRelAB.y;
	float top = log2( float( textureSize( bumpMap, 0 ).x ) );
	float wide = textureLod( bumpMap, at, max( top - 3.5, tpRelLod ) ).x - tpRelH;
	float tight = textureLod( bumpMap, at, max( top - 5.5, tpRelLod ) ).x - tpRelH;
	// metres of a texel at those sizes
	float m = 1.0 / max( length( tpRelA * tpRelDx.x + tpRelB * tpRelDy.x ), 1e-6 );
	float slope = max( 0.0, wide ) * tpRelDeep / ( m * 0.09 ) + max( 0.0, tight ) * tpRelDeep / ( m * 0.022 );
	return 1.0 / ( 1.0 + 1.3 * slope );
	#endif
}
#endif
`;

const ON = (/** @type {string} */ code) => '\n#ifdef TP_RELIEF_ON\n\t' + code + '\n#endif\n';
/** every read of a map at its own UV goes through one macro: stock unless the material has relief */
const MACRO = '#ifndef tpTex\n#define tpTex texture2D\n#endif\n';
const READ = /texture2D\( (\w+), (v\w+Uv) \)/g;
const READERS = ['map_fragment', 'alphamap_fragment', 'roughnessmap_fragment', 'metalnessmap_fragment', 'normal_fragment_maps', 'clearcoat_normal_fragment_maps', 'emissivemap_fragment', 'aomap_fragment'];

let installed = false;

/** Put the blocks in three's chunks (once). Programs compiled before it are untouched. @param {any} [C] the chunks */
export function installReliefShader(C = THREE.ShaderChunk) {
	if (C === THREE.ShaderChunk) {
		if (installed) return;
		installed = true;
	}
	for (const name of READERS) C[name] = MACRO + C[name].replace(READ, 'tpTex( $1, $2 )');
	C.bumpmap_pars_fragment += PARS;
	C.clipping_planes_fragment += ON('tpRelief( - vViewPosition );');
	C.normal_fragment_maps = C.normal_fragment_maps.replace('normal = perturbNormalArb(', '\n#ifdef TP_RELIEF_ON\n\tif ( tpRelBump > 0.0 ) normal = tpRelNormal( normal ); else\n#endif\n\tnormal = perturbNormalArb(');
	C.lights_fragment_begin = C.lights_fragment_begin.replaceAll('RE_Direct( directLight,', ON('if ( directLight.visible ) directLight.color *= tpRelShadow( directLight.direction );') + 'RE_Direct( directLight,');
	C.aomap_fragment += ON('float tpRelAo = tpRelOpen(); reflectedLight.indirectDiffuse *= tpRelAo; reflectedLight.indirectSpecular *= tpRelAo;');
}

/** The defines a material with relief carries. @param {{shadow: boolean, cut: boolean}} relief @param {boolean} low */
export function reliefDefines(relief, low) {
	const L = low ? RELIEF_LEVELS.low : RELIEF_LEVELS.full;
	return {
		TP_RELIEF: '',
		TP_RELIEF_NEAR: L.near,
		TP_RELIEF_FAR: L.far,
		TP_RELIEF_REFINE: L.refine,
		TP_RELIEF_SHADOWS: relief.shadow ? L.shadow : 0,
		TP_RELIEF_LIGHTS: L.lights,
		TP_RELIEF_FADE: L.fade,
		...(low ? { TP_RELIEF_LITE: '' } : {}),
		...(relief.cut ? { TP_RELIEF_CUT: '', USE_UV: '' } : {})
	};
}
