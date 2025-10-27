<template>
  <div ref="containerRef" class="scene-container"></div>
</template>

<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from "vue";
import * as THREE from "three";
import { GPUComputationRenderer } from "three/examples/jsm/misc/GPUComputationRenderer.js";
import { SimplexNoise } from "three/examples/jsm/math/SimplexNoise.js";

const containerRef = ref<HTMLElement | null>(null);

// three.js core
let renderer: THREE.WebGLRenderer | null = null;
let scene: THREE.Scene;
let camera: THREE.PerspectiveCamera;
let animationId = 0;

// interaction
const raycaster = new THREE.Raycaster();
const mouseCoords = new THREE.Vector2();
let mouseMoved = false;
let meshRay: THREE.Mesh | null = null;
let pressImpulseFrames = 0;
const pressPoint = new THREE.Vector2();

// water sim constants
const WIDTH = 128; // simulation texture width
const BOUNDS = 512; // water size
const BOUNDS_HALF = BOUNDS * 0.5;

// GPGPU
let gpuCompute: GPUComputationRenderer;
let heightmapVariable: any;
let waterUniforms: any;

// water mesh
let waterMesh: THREE.Mesh | null = null;

onMounted(() => {
  if (!containerRef.value) return;

  // renderer
  renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  const { clientWidth, clientHeight } = containerRef.value;
  renderer.setSize(clientWidth, clientHeight);
  renderer.setAnimationLoop(animate);
  containerRef.value.appendChild(renderer.domElement);

  // scene & camera
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(75, clientWidth / clientHeight, 1, 3000);
  camera.position.set(0, 200, 350);
  camera.lookAt(0, 0, 0);

  // lights
  const sun = new THREE.DirectionalLight(0xffffff, 3.0);
  sun.position.set(300, 400, 175);
  scene.add(sun);
  const sun2 = new THREE.DirectionalLight(0x40a040, 2.0);
  sun2.position.set(-100, 350, -200);
  scene.add(sun2);

  initWater();

  // events
  const canvas = renderer.domElement;
  canvas.style.touchAction = "none";
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointerleave", () => (mouseMoved = false));
  window.addEventListener("resize", onWindowResize);
});

onBeforeUnmount(() => {
  cancelAnimationFrame(animationId);
  window.removeEventListener("resize", onWindowResize);
  if (renderer)
    renderer.domElement.removeEventListener("pointermove", onPointerMove);

  // dispose scene objects
  if (waterMesh) {
    waterMesh.geometry.dispose();
    (waterMesh.material as THREE.Material).dispose();
    waterMesh = null;
  }

  // dispose renderer
  if (renderer) {
    renderer.dispose();
    if (renderer.domElement.parentNode)
      renderer.domElement.parentNode.removeChild(renderer.domElement);
    renderer = null;
  }

  // dispose gpu if available
  (gpuCompute as any)?.dispose?.();
});

function onPointerMove(event: PointerEvent) {
  if (!renderer) return;
  // primary pointer only
  // @ts-ignore - isPrimary exists on PointerEvent
  if (event.isPrimary === false) return;
  const rect = renderer.domElement.getBoundingClientRect();
  mouseCoords.set(
    ((event.clientX - rect.left) / rect.width) * 2 - 1,
    (-(event.clientY - rect.top) / rect.height) * 2 + 1
  );
  mouseMoved = true;
}

function onPointerDown(event: PointerEvent) {
  if (!renderer) return;
  // @ts-ignore
  if (event.isPrimary === false) return;
  const rect = renderer.domElement.getBoundingClientRect();
  const ndc = new THREE.Vector2(
    ((event.clientX - rect.left) / rect.width) * 2 - 1,
    (-(event.clientY - rect.top) / rect.height) * 2 + 1
  );
  raycaster.setFromCamera(ndc, camera);
  const hit = raycaster.intersectObject(meshRay!);
  if (hit.length > 0) {
    const point = hit[0].point;
    pressPoint.set(point.x, point.z);
    pressImpulseFrames = 8; // sustain for a few frames so it's visible
  }
}

function onWindowResize() {
  if (!renderer || !containerRef.value) return;
  const { clientWidth, clientHeight } = containerRef.value;
  camera.aspect = clientWidth / clientHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(clientWidth, clientHeight);
}

function initWater() {
  // geometry
  const geometry = new THREE.PlaneGeometry(
    BOUNDS,
    BOUNDS,
    WIDTH - 1,
    WIDTH - 1
  );

  // material: clone of MeshPhong with custom vertex shader
  const material = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([
      THREE.ShaderLib["phong"].uniforms,
      { heightmap: { value: null } },
    ]),
    vertexShader: waterVertexShader,
    fragmentShader: THREE.ShaderChunk["meshphong_frag"],
  });
  material.lights = true;
  (material.uniforms as any).diffuse.value = new THREE.Color(0x0040c0);
  (material.uniforms as any).specular.value = new THREE.Color(0x111111);
  (material.uniforms as any).shininess.value = Math.max(50, 1e-4);
  (material.uniforms as any).opacity.value = (material as any).opacity;
  material.defines = Object.assign({}, material.defines, {
    WIDTH: WIDTH.toFixed(1),
    BOUNDS: BOUNDS.toFixed(1),
  });

  waterUniforms = material.uniforms;

  waterMesh = new THREE.Mesh(geometry, material);
  waterMesh.rotation.x = -Math.PI / 2;
  waterMesh.matrixAutoUpdate = false;
  waterMesh.updateMatrix();
  scene.add(waterMesh);

  // raycast helper plane
  const geometryRay = new THREE.PlaneGeometry(BOUNDS, BOUNDS, 1, 1);
  meshRay = new THREE.Mesh(
    geometryRay,
    new THREE.MeshBasicMaterial({ color: 0xffffff, visible: false })
  );
  meshRay.rotation.x = -Math.PI / 2;
  meshRay.matrixAutoUpdate = false;
  meshRay.updateMatrix();
  scene.add(meshRay);

  // GPGPU compute setup
  gpuCompute = new GPUComputationRenderer(WIDTH, WIDTH, renderer!);
  const heightmap0 = gpuCompute.createTexture();
  // initialize heights with simplex noise (matches official demo)
  const simplex = new SimplexNoise();
  const waterMaxHeight = 10;
  const pixels = heightmap0.image.data as Float32Array;
  let p = 0;
  for (let j = 0; j < WIDTH; j++) {
    for (let i = 0; i < WIDTH; i++) {
      const x = (i * 128) / WIDTH;
      const y = (j * 128) / WIDTH;
      let multR = waterMaxHeight;
      let mult = 0.025;
      let r = 0;
      for (let k = 0; k < 15; k++) {
        r += multR * simplex.noise(x * mult, y * mult);
        multR *= 0.53 + 0.025 * k;
        mult *= 1.25;
      }
      pixels[p + 0] = r;
      pixels[p + 1] = r;
      pixels[p + 2] = 0;
      pixels[p + 3] = 1;
      p += 4;
    }
  }

  heightmapVariable = gpuCompute.addVariable(
    "heightmap",
    heightmapFragmentShader,
    heightmap0
  );
  gpuCompute.setVariableDependencies(heightmapVariable, [heightmapVariable]);
  heightmapVariable.material.uniforms["mousePos"] = {
    value: new THREE.Vector2(10000, 10000),
  };
  heightmapVariable.material.uniforms["mouseSize"] = { value: 20.0 };
  // moderate damping so waves decay reasonably
  heightmapVariable.material.uniforms["viscosityConstant"] = { value: 0.985 };
  heightmapVariable.material.uniforms["heightCompensation"] = { value: 0 };
  heightmapVariable.material.defines = Object.assign(
    {},
    heightmapVariable.material.defines,
    {
      BOUNDS: BOUNDS.toFixed(1),
    }
  );

  const error = gpuCompute.init();
  if (error !== null) console.error(error);
}

function animate() {
  animationId = requestAnimationFrame(animate);

  // update mouse interaction uniform
  const uniforms = heightmapVariable.material.uniforms;
  if (pressImpulseFrames > 0) {
    uniforms["mousePos"].value.set(pressPoint.x, pressPoint.y);
    pressImpulseFrames--;
  } else if (mouseMoved) {
    raycaster.setFromCamera(mouseCoords, camera);
    const intersects = raycaster.intersectObject(meshRay!);
    if (intersects.length > 0) {
      const point = intersects[0].point;
      uniforms["mousePos"].value.set(point.x, point.z);
    } else {
      uniforms["mousePos"].value.set(10000, 10000);
    }
    mouseMoved = false;
  } else {
    uniforms["mousePos"].value.set(10000, 10000);
  }

  // compute simulation step
  gpuCompute.compute();

  // update water heightmap uniform
  waterUniforms["heightmap"].value =
    gpuCompute.getCurrentRenderTarget(heightmapVariable).texture;

  // render
  renderer!.render(scene, camera);
}

// Official example shaders (fragment compute and vertex water) adapted for module use
const heightmapFragmentShader = `
  #include <common>

  uniform vec2 mousePos;
  uniform float mouseSize;
  uniform float viscosityConstant;
  uniform float heightCompensation;

  void main() {
    vec2 cellSize = 1.0 / resolution.xy;
    vec2 uv = gl_FragCoord.xy * cellSize;

    // heightmapValue.x == height from previous frame
    // heightmapValue.y == height from penultimate frame
    // heightmapValue.z, heightmapValue.w not used
    vec4 heightmapValue = texture2D(heightmap, uv);

    // Neighbours
    vec4 north = texture2D(heightmap, uv + vec2(0.0, cellSize.y));
    vec4 south = texture2D(heightmap, uv + vec2(0.0, -cellSize.y));
    vec4 east  = texture2D(heightmap, uv + vec2(cellSize.x, 0.0));
    vec4 west  = texture2D(heightmap, uv + vec2(-cellSize.x, 0.0));

    // Update rule
    float newHeight = ((north.x + south.x + east.x + west.x) * 0.5 - heightmapValue.y) * viscosityConstant;

    // Mouse influence
    float mousePhase = clamp(length((uv - vec2(0.5)) * BOUNDS - vec2(mousePos.x, -mousePos.y)) * PI / mouseSize, 0.0, PI);
    newHeight += (cos(mousePhase) + 1.0) * 0.12;

    heightmapValue.y = heightmapValue.x;
    heightmapValue.x = newHeight;

    gl_FragColor = heightmapValue;
  }
`;

const waterVertexShader = `
  uniform sampler2D heightmap;

  #define PHONG

  varying vec3 vViewPosition;

  #ifndef FLAT_SHADED
    varying vec3 vNormal;
  #endif

  #include <common>
  #include <uv_pars_vertex>
  #include <displacementmap_pars_vertex>
  #include <envmap_pars_vertex>
  #include <color_pars_vertex>
  #include <morphtarget_pars_vertex>
  #include <skinning_pars_vertex>
  #include <shadowmap_pars_vertex>
  #include <logdepthbuf_pars_vertex>
  #include <clipping_planes_pars_vertex>

  void main() {
    vec2 cellSize = vec2(1.0 / WIDTH, 1.0 / WIDTH);

    #include <uv_vertex>
    #include <color_vertex>

    // Compute normal from heightmap
    vec3 objectNormal = vec3(
      (texture2D(heightmap, uv + vec2(-cellSize.x, 0.0)).x - texture2D(heightmap, uv + vec2(cellSize.x, 0.0)).x) * WIDTH / BOUNDS,
      (texture2D(heightmap, uv + vec2(0.0, -cellSize.y)).x - texture2D(heightmap, uv + vec2(0.0, cellSize.y)).x) * WIDTH / BOUNDS,
      1.0
    );

    #include <morphnormal_vertex>
    #include <skinbase_vertex>
    #include <skinnormal_vertex>
    #include <defaultnormal_vertex>

    #ifndef FLAT_SHADED
      vNormal = normalize(transformedNormal);
    #endif

    float heightValue = texture2D(heightmap, uv).x;
    vec3 transformed = vec3(position.x, position.y, heightValue);

    #include <morphtarget_vertex>
    #include <skinning_vertex>
    #include <displacementmap_vertex>
    #include <project_vertex>
    #include <logdepthbuf_vertex>
    #include <clipping_planes_vertex>

    vViewPosition = - mvPosition.xyz;

    #include <worldpos_vertex>
    #include <envmap_vertex>
    #include <shadowmap_vertex>
  }
`;
</script>

<style scoped>
.scene-container {
  width: 100vw;
  height: 100vh;
  overflow: hidden;
}
</style>
