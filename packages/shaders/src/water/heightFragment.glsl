// Placeholder - integrate from three.js webgl_gpgpu_water example
precision highp float;
uniform sampler2D heightmap;
varying vec2 vUv;
void main() {
    gl_FragColor = texture2D(heightmap, vUv);
}
