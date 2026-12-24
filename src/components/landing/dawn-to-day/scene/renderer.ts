/**
 * Draws the farm and the sky with WebGL 2. The sky goes behind the page's words and the farm in
 * front of them, so there are two canvases and two small renderers. Neither keeps a clock: they
 * draw one picture for the light and the view they are given.
 */

import { display } from "./colour";
import { GROUND_BYTES, lampPosition, SQUARE_BYTES, type Field } from "./field";
import type { Light, Rgb } from "./light";

/** Where the camera is and how the picture sits in the canvas. Lengths are CSS pixels. */
export type View = {
  width: number;
  height: number;
  /** Device pixels for each CSS pixel. */
  ratio: number;
  focal: number;
  /** The horizon, from the top of the canvas; it can lie outside. */
  horizon: number;
  /** The middle of the view, from the left. */
  centre: number;
  /** The camera's height above the ground, in metres. */
  eye: number;
  /** Seconds of wind; the same number gives the same picture. */
  wind: number;
  /** How hard it blows: 0 is a still morning. */
  breeze: number;
};

const AIR = /* glsl */ `
uniform vec3 u_sunDirection;
uniform vec3 u_sun;
uniform vec3 u_ambient;
uniform vec3 u_haze;
uniform float u_hazeAmount;
uniform vec3 u_glow;
uniform float u_night;

/* In the dark the eye sees light and dark but no colour, so every petal ends up the same. */
vec3 inTheDark(vec3 colour, float petal) {
  float bright = dot(colour, vec3(0.2126, 0.7152, 0.0722));
  float same = mix(mix(bright, 0.1, 0.78), 0.33 + bright * 0.2, petal);
  return mix(colour, same * vec3(0.84, 0.95, 1.22), u_night);
}
vec3 lit(vec3 colour, vec3 normal, float sky, float reach, float through) {
  float low = 1.0 - smoothstep(0.04, 0.42, u_sunDirection.y);
  float front = max(dot(normal, u_sunDirection), 0.0);
  float behind = max(u_sunDirection.z, 0.0) * through;
  float direct = mix(front * (0.55 + 0.45 * sky), (front * 0.75 + behind) * reach, low);
  return colour * (u_ambient * sky * (0.62 + 0.38 * normal.y) + u_sun * (direct + through * 0.16 * sky));
}
vec3 inTheAir(vec3 colour, vec3 place) {
  float far = length(place);
  float amount = 1.0 - exp(-far * 0.00088 * u_hazeAmount);
  float towards = max(dot(normalize(place), normalize(vec3(u_sunDirection.x, 0.02, u_sunDirection.z))), 0.0);
  return mix(colour, u_haze + u_glow * pow(towards, 22.0) * 0.55, amount);
}
vec3 display(vec3 colour) {
  colour = colour / (1.0 + max(max(colour.r, colour.g), colour.b) * 0.18) * 1.12;
  return mix(colour * 12.92, 1.055 * pow(max(colour, 0.0031308), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, colour));
}
`;

const PROJECT = /* glsl */ `
uniform vec2 u_size;
uniform vec2 u_middle;
uniform float u_focal;
uniform float u_eye;
uniform float u_pixel;

vec4 onScreen(vec2 pixels, float z) {
  vec2 clip = (u_middle + pixels) / u_size * 2.0 - 1.0;
  return vec4(clip * z, z - 1.4, z);
}
`;

const SQUARES_VERTEX = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec2 a_corner;
layout(location = 1) in vec3 a_place;
layout(location = 2) in vec4 a_shape;
layout(location = 3) in vec4 a_colour;
layout(location = 4) in vec4 a_traits;
layout(location = 5) in vec4 a_more;
uniform float u_open;
uniform float u_lamp;
uniform float u_wind;
uniform float u_breeze;
flat out vec3 v_colour;
${PROJECT}
${AIR}
void main() {
  float delay = a_traits.x;
  float open = smoothstep(delay * 0.62, delay * 0.62 + 0.38, u_open);
  float kind = floor(a_more.x * 255.0 + 0.5);
  float petal = step(0.72, a_colour.a);
  vec2 size = a_shape.xy;
  if (kind == 1.0) size *= smoothstep(0.35, 0.9, open);
  else size *= mix(1.0, mix(0.86, 1.0, open), petal);

  vec3 place = a_place;
  /* Shut, the eight squares are pressed into one narrow bud. */
  place.xy += a_shape.zw * mix(vec2(0.07, 0.27), vec2(1.0), open);
  float gust = sin(u_wind * 1.1 + place.x * 0.35 + place.z * 0.22) * 0.6
    + sin(u_wind * 1.9 + place.x * 0.9 - place.z * 0.4) * 0.4;
  place.x += gust * 0.022 * a_traits.y * u_breeze;

  vec3 normal = vec3(a_more.z * 2.0 - 1.0, 0.0, a_more.w * 2.0 - 1.0);
  normal = normalize(vec3(normal.x, sqrt(max(0.05, 1.0 - dot(normal.xz, normal.xz))), normal.z));

  vec3 colour = a_colour.rgb * a_colour.rgb;
  float bud = a_more.y * (1.0 - open);
  colour = mix(colour, vec3(0.16, 0.27, 0.1), bud * (1.0 - u_night));
  colour = lit(inTheDark(colour, petal), normal, a_traits.z, a_traits.w, a_colour.a);
  if (kind == 2.0) colour = mix(colour, vec3(1.0, 0.58, 0.2) * 1.15, u_lamp);
  vec3 seen = vec3(place.x, place.y - u_eye, place.z);
  colour = kind == 2.0 ? mix(inTheAir(colour, seen), colour, u_lamp) : inTheAir(colour, seen);
  v_colour = display(colour);

  float scale = u_focal / place.z;
  vec2 pixels = vec2(place.x, place.y - u_eye) * scale;
  vec2 extent = max(size * scale, vec2(u_pixel) * step(0.0001, size.x));
  gl_Position = onScreen(pixels + a_corner * extent, place.z);
}`;

const SOLID_FRAGMENT = /* glsl */ `#version 300 es
precision highp float;
flat in vec3 v_colour;
uniform float u_grain;
out vec4 colour;
${
  /* glsl */ `
float noise(vec2 at) { return fract(sin(dot(at, vec2(12.9898, 78.233))) * 43758.5453); }
`
}
void main() {
  float grain = (noise(floor(gl_FragCoord.xy)) - 0.5) * u_grain;
  colour = vec4(clamp(v_colour + grain, 0.0, 1.0), 1.0);
}`;

const GROUND_VERTEX = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec3 a_place;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec4 a_colour;
out vec3 v_colour;
${PROJECT}
${AIR}
void main() {
  vec3 colour = inTheDark(a_colour.rgb * a_colour.rgb, 0.0);
  colour = lit(colour, normalize(a_normal), a_place.z < 90.0 ? 0.42 : 0.9, a_place.z < 90.0 ? 0.12 : 1.0, 0.1);
  vec3 seen = vec3(a_place.x, a_place.y - u_eye, a_place.z);
  v_colour = inTheAir(colour, seen);
  gl_Position = onScreen(seen.xy * u_focal / a_place.z, a_place.z);
}`;

const GROUND_FRAGMENT = /* glsl */ `#version 300 es
precision highp float;
in vec3 v_colour;
uniform float u_grain;
out vec4 colour;
${AIR}
float noise(vec2 at) { return fract(sin(dot(at, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  float grain = (noise(floor(gl_FragCoord.xy)) - 0.5) * u_grain;
  colour = vec4(clamp(display(v_colour) + grain, 0.0, 1.0), 1.0);
}`;

/* Mist and lamplight: soft shapes laid over the farm. Premultiplied, so light can add without covering. */
const VEIL_VERTEX = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec2 a_corner;
uniform vec3 u_place;
uniform vec2 u_extent;
out vec2 v_at;
${PROJECT}
void main() {
  v_at = a_corner + 0.5;
  vec2 pixels = (vec2(u_place.x, u_place.y - u_eye) + a_corner * u_extent) * u_focal / u_place.z;
  gl_Position = onScreen(pixels, u_place.z);
}`;

const VEIL_FRAGMENT = /* glsl */ `#version 300 es
precision highp float;
in vec2 v_at;
uniform vec3 u_colour;
uniform float u_strength;
uniform float u_kind;
uniform float u_seed;
out vec4 colour;
float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
float value(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
void main() {
  if (u_kind > 0.5) {
    float out_ = length((v_at - 0.5) * 2.0);
    float shine = exp(-out_ * 5.5) * 0.85 + exp(-out_ * 2.2) * 0.16;
    shine *= smoothstep(1.0, 0.6, out_);
    colour = vec4(u_colour * shine * u_strength, 0.0);
    return;
  }
  vec2 p = vec2(v_at.x * 13.0 + u_seed, v_at.y * 1.6 + u_seed * 0.3);
  float cloud = value(p) * 0.6 + value(p * vec2(2.3, 2.0) + 7.1) * 0.28 + value(p * vec2(5.1, 3.0) + 3.3) * 0.12;
  float body = smoothstep(0.0, 0.35, v_at.y) * smoothstep(1.0, 0.3, v_at.y);
  float alpha = clamp(body * smoothstep(0.18, 0.75, cloud) * u_strength, 0.0, 1.0);
  colour = vec4(u_colour * alpha, alpha);
}`;

const SKY_VERTEX = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec2 a_corner;
void main() { gl_Position = vec4(a_corner * 2.0, 0.0, 1.0); }`;

const SKY_FRAGMENT = /* glsl */ `#version 300 es
precision highp float;
uniform vec2 u_size;
uniform vec2 u_middle;
uniform float u_focal;
uniform float u_ratio;
uniform vec3 u_top;
uniform vec3 u_mid;
uniform vec3 u_low;
uniform vec3 u_glow;
uniform float u_glowAmount;
uniform vec2 u_sunAt;
uniform vec3 u_cloud;
uniform float u_cloudAmount;
uniform float u_drift;
uniform float u_stars;
out vec4 colour;
float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
float value(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float cloudy(vec2 p) {
  float sum = 0.0, part = 0.5;
  mat2 turn = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 5; i++) { sum += part * value(p); p = turn * p * 2.03 + 9.7; part *= 0.5; }
  return sum;
}
/* Four numbers for a patch of sky, the same on every graphics card. The last part of the seed was picked so that
   at common window sizes no bright star stands behind the words of the first screen. */
vec4 dice(ivec2 cell) {
  uvec4 v = uvec4(uvec2(cell + 512), 7u, 4785u) * 1664525u + 1013904223u;
  v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z;
  v ^= v >> 16u;
  v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z;
  return vec4(v >> 8u) / 16777216.0;
}
/* The stars are squares too. At most one in every patch of sky of four degrees. */
float star(vec2 at) {
  vec4 one = dice(ivec2(floor(at / 4.0)));
  vec2 away = abs(fract(at / 4.0) - one.xy * 0.8 - 0.1) * 4.0;
  float size = mix(0.035, 0.075, one.z * one.z * one.z);
  float pixel = 57.3 / (u_focal * u_ratio);
  vec2 inside = 1.0 - smoothstep(vec2(size), vec2(size + pixel), away);
  return inside.x * inside.y * step(0.62, one.w) * mix(0.3, 0.85, (one.w - 0.62) / 0.38);
}
vec3 display(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(max(c, 0.0031308), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
void main() {
  /* Degrees to the right of the middle of the view, and above the horizon. */
  vec2 at = degrees(atan((gl_FragCoord.xy / u_ratio - u_middle) / u_focal));
  float up = max(at.y, 0.0);
  vec3 sky = mix(u_low, u_mid, smoothstep(0.0, 15.0, up));
  sky = mix(sky, u_top, smoothstep(9.0, 44.0, up));

  vec2 away = vec2((at.x - u_sunAt.x) * 0.62, at.y - max(u_sunAt.y, -1.5));
  float far = length(away);
  float halo = exp(-far / 4.2) * 0.75 + exp(-far / 13.0) * 0.5;
  float band = exp(-up / 5.5) * exp(-abs(at.x - u_sunAt.x) / 34.0) * 0.55;
  sky = mix(sky, u_glow, clamp((halo + band) * u_glowAmount, 0.0, 1.0));

  float rise = tan(radians(max(up, 1.0)));
  vec2 roof = vec2(tan(radians(at.x)), 1.0) / rise;
  vec2 p = vec2(roof.x * 0.75 + roof.y * 0.35, roof.y * 1.9) * 0.9 + vec2(u_drift, 0.0);
  float bend = cloudy(p * 0.6 + 3.0);
  float body = cloudy(p + bend * 1.3);
  float wisps = smoothstep(0.5, 0.82, body) * smoothstep(1.6, 7.0, up) * (1.0 - smoothstep(24.0, 60.0, up) * 0.5);
  vec3 shade = mix(u_cloud, u_glow, clamp(exp(-far / 16.0) * u_glowAmount, 0.0, 1.0));
  sky = mix(sky, shade, wisps * u_cloudAmount);

  if (u_stars > 0.0)
    sky = mix(sky, vec3(0.78, 0.83, 1.0), star(at) * u_stars * smoothstep(5.0, 16.0, up) * (1.0 - wisps * 0.8));

  float disc = smoothstep(2.02, 1.9, length(at - u_sunAt));
  sky = mix(sky, vec3(1.0, 0.93, 0.76), disc * step(-3.0, u_sunAt.y));

  float dither = (hash(gl_FragCoord.xy) - 0.5) / 90.0;
  colour = vec4(display(sky) + dither, 1.0);
}`;

type Program = { program: WebGLProgram; at: (name: string) => WebGLUniformLocation | null };

function build(gl: WebGL2RenderingContext, vertex: string, fragment: string): Program {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? "shader");
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? "program");
  const places = new Map<string, WebGLUniformLocation | null>();
  return {
    program,
    at: (name) => {
      if (!places.has(name)) places.set(name, gl.getUniformLocation(program, name));
      return places.get(name)!;
    },
  };
}

function corners(gl: WebGL2RenderingContext) {
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  return buffer;
}

function fit(gl: WebGL2RenderingContext, view: View) {
  const canvas = gl.canvas as HTMLCanvasElement;
  const width = Math.max(1, Math.round(view.width * view.ratio));
  const height = Math.max(1, Math.round(view.height * view.ratio));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  gl.viewport(0, 0, width, height);
}

const RAD = Math.PI / 180;
const times = ([r, g, b]: Rgb, by: number): [number, number, number] => [r * by, g * by, b * by];

/** The mist between the hills: how far away, from which height to which, how thick. */
const MIST: ReadonlyArray<readonly [number, number, number, number]> = [
  [1700, 4, 120, 0.7],
  [820, -6, 46, 0.62],
  [452, -10, 24, 0.6],
  [268, -12, 11, 0.62],
  [180, -12, 6, 0.55],
  [116, -8, 3.4, 0.4],
];

export type Renderer<Input extends unknown[]> = { draw: (...input: Input) => void; dispose: () => void };

export function createFarmRenderer(gl: WebGL2RenderingContext, field: Field): Renderer<[light: Light, view: View]> {
  const squares = build(gl, SQUARES_VERTEX, SOLID_FRAGMENT);
  const ground = build(gl, GROUND_VERTEX, GROUND_FRAGMENT);
  const veil = build(gl, VEIL_VERTEX, VEIL_FRAGMENT);
  const lamp = lampPosition();

  const squaresArray = gl.createVertexArray();
  gl.bindVertexArray(squaresArray);
  const cornersBuffer = corners(gl);
  const squaresBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, squaresBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, field.squares, gl.STATIC_DRAW);
  const each = (location: number, size: number, type: number, normalized: boolean, offset: number) => {
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, size, type, normalized, SQUARE_BYTES, offset);
    gl.vertexAttribDivisor(location, 1);
  };
  each(1, 3, gl.FLOAT, false, 0);
  each(2, 4, gl.FLOAT, false, 12);
  each(3, 4, gl.UNSIGNED_BYTE, true, 28);
  each(4, 4, gl.UNSIGNED_BYTE, true, 32);
  each(5, 4, gl.UNSIGNED_BYTE, true, 36);

  const groundArray = gl.createVertexArray();
  gl.bindVertexArray(groundArray);
  const groundBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, groundBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, field.ground, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, GROUND_BYTES, 0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, GROUND_BYTES, 12);
  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, GROUND_BYTES, 24);
  const trianglesBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, trianglesBuffer);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, field.triangles, gl.STATIC_DRAW);

  const veilArray = gl.createVertexArray();
  gl.bindVertexArray(veilArray);
  const veilBuffer = corners(gl);
  gl.bindVertexArray(null);

  const frame = ({ at }: Program, view: View) => {
    gl.uniform2f(at("u_size"), view.width, view.height);
    gl.uniform2f(at("u_middle"), view.centre, view.height - view.horizon);
    gl.uniform1f(at("u_focal"), view.focal);
    gl.uniform1f(at("u_eye"), view.eye);
    gl.uniform1f(at("u_pixel"), 1 / view.ratio);
  };
  const air = ({ at }: Program, light: Light) => {
    const up = light.sunHeight * RAD;
    const side = light.sunSide * RAD;
    gl.uniform3f(at("u_sunDirection"), Math.sin(side) * Math.cos(up), Math.sin(up), Math.cos(side) * Math.cos(up));
    gl.uniform3fv(at("u_sun"), times(light.sun, light.sunAmount));
    gl.uniform3fv(at("u_ambient"), times(light.ambient, light.ambientAmount * 1.25));
    gl.uniform3fv(at("u_haze"), light.haze);
    gl.uniform1f(at("u_hazeAmount"), light.hazeAmount);
    gl.uniform3fv(at("u_glow"), times(light.glow, light.glowAmount));
    gl.uniform1f(at("u_night"), light.night);
    gl.uniform1f(at("u_grain"), 0.045);
  };

  return {
    draw(light, view) {
      fit(gl, view);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.disable(gl.BLEND);

      gl.useProgram(squares.program);
      frame(squares, view);
      air(squares, light);
      gl.uniform1f(squares.at("u_open"), light.open);
      gl.uniform1f(squares.at("u_lamp"), light.lamp);
      gl.uniform1f(squares.at("u_wind"), view.wind);
      gl.uniform1f(squares.at("u_breeze"), view.breeze);
      gl.bindVertexArray(squaresArray);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, field.squareCount);

      gl.useProgram(ground.program);
      frame(ground, view);
      air(ground, light);
      gl.bindVertexArray(groundArray);
      gl.drawElements(gl.TRIANGLES, field.triangles.length, gl.UNSIGNED_INT, 0);

      gl.useProgram(veil.program);
      frame(veil, view);
      gl.bindVertexArray(veilArray);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      if (light.mist > 0.01) {
        gl.uniform1f(veil.at("u_kind"), 0);
        for (const [z, bottom, top, thick] of MIST) {
          const white = display(mixed(light.haze, light.glow, 0.35));
          gl.uniform3f(veil.at("u_place"), 0, (bottom + top) / 2, z);
          gl.uniform2f(veil.at("u_extent"), z * 2.6, top - bottom);
          gl.uniform3fv(veil.at("u_colour"), white);
          gl.uniform1f(veil.at("u_strength"), light.mist * thick);
          gl.uniform1f(veil.at("u_seed"), z * 0.37);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }
      }
      if (light.lamp > 0.01) {
        gl.uniform1f(veil.at("u_kind"), 1);
        gl.uniform3f(veil.at("u_place"), lamp[0], lamp[1], lamp[2] - 2);
        gl.uniform2f(veil.at("u_extent"), 30, 30);
        gl.uniform3f(veil.at("u_colour"), 1, 0.66, 0.3);
        gl.uniform1f(veil.at("u_strength"), light.lamp * 0.8);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
      gl.depthMask(true);
      gl.bindVertexArray(null);
    },
    dispose() {
      for (const buffer of [cornersBuffer, squaresBuffer, groundBuffer, trianglesBuffer, veilBuffer])
        gl.deleteBuffer(buffer);
      for (const array of [squaresArray, groundArray, veilArray]) gl.deleteVertexArray(array);
      for (const { program } of [squares, ground, veil]) gl.deleteProgram(program);
    },
  };
}

export function createSkyRenderer(gl: WebGL2RenderingContext): Renderer<[light: Light, view: View]> {
  const sky = build(gl, SKY_VERTEX, SKY_FRAGMENT);
  const array = gl.createVertexArray();
  gl.bindVertexArray(array);
  const buffer = corners(gl);
  gl.bindVertexArray(null);
  return {
    draw(light, view) {
      fit(gl, view);
      const { at } = sky;
      gl.useProgram(sky.program);
      gl.uniform2f(at("u_size"), view.width, view.height);
      gl.uniform2f(at("u_middle"), view.centre, view.height - view.horizon);
      gl.uniform1f(at("u_focal"), view.focal);
      gl.uniform1f(at("u_ratio"), view.ratio);
      gl.uniform3fv(at("u_top"), light.top);
      gl.uniform3fv(at("u_mid"), light.middle);
      gl.uniform3fv(at("u_low"), light.low);
      gl.uniform3fv(at("u_glow"), light.glow);
      gl.uniform1f(at("u_glowAmount"), light.glowAmount);
      gl.uniform2f(at("u_sunAt"), light.sunSide, light.sunHeight);
      gl.uniform3fv(at("u_cloud"), light.cloud);
      gl.uniform1f(at("u_cloudAmount"), light.cloudAmount);
      gl.uniform1f(at("u_drift"), light.hour * 0.05);
      gl.uniform1f(at("u_stars"), light.stars);
      gl.bindVertexArray(array);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.bindVertexArray(null);
    },
    dispose() {
      gl.deleteBuffer(buffer);
      gl.deleteVertexArray(array);
      gl.deleteProgram(sky.program);
    },
  };
}

const mixed = (a: Rgb, b: Rgb, part: number): Rgb => [
  a[0] + (b[0] - a[0]) * part,
  a[1] + (b[1] - a[1]) * part,
  a[2] + (b[2] - a[2]) * part,
];
