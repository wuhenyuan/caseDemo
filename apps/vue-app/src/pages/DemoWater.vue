<template>
  <div ref="containerRef" class="scene-container"></div>
  <div class="panel">
    <label>
      泡沫宽度
      <input
        type="range"
        min="0"
        max="2"
        step="0.01"
        v-model.number="foamWidth"
      />
    </label>
    <label>
      发光强度
      <input
        type="range"
        min="0"
        max="3"
        step="0.01"
        v-model.number="glowIntensity"
      />
    </label>
    <label>
      雨滴强度
      <input
        type="range"
        min="0"
        max="1"
        step="0.01"
        v-model.number="rainStrength"
      />
    </label>
  </div>
</template>

<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, watch } from "vue";
import * as THREE from "three";
import { GPUComputationRenderer } from "three/examples/jsm/misc/GPUComputationRenderer.js";
import { SimplexNoise } from "three/examples/jsm/math/SimplexNoise.js";
import { ThreeRenderer } from "@three-sdk/ThreeRenderer";
import { MeshWaterMaterial } from "@three-sdk/materials/MeshWaterMaterial";
import type { MaterialPluginContext } from "@three-sdk/materialPlugin";

const containerRef = ref<HTMLElement | null>(null);
const foamWidth = ref(0.15);
const glowIntensity = ref(1.2);
const rainStrength = ref(0.4);

let renderer: ThreeRenderer | null = null;
let gpuCompute: GPUComputationRenderer | null = null;
let heightmapVariable: any;
let waterMesh: THREE.Mesh | null = null;
let waterMaterial: MeshWaterMaterial | null = null;
let pluginContext: MaterialPluginContext | null = null;

const simSize = 128;
const waterBounds = 40;

onMounted(async () => {
  if (!containerRef.value) return;

  debugger;
  renderer = new ThreeRenderer();
  renderer.mount(containerRef.value);

  const scene = renderer.getScene();
  const threeRenderer = renderer.getWebGLRenderer();
  const camera = renderer.getCamera();
  camera.position.set(0, 15, 20);
  camera.lookAt(0, 0, 0);

  const directional = new THREE.DirectionalLight(0xffffff, 3);
  directional.position.set(10, 15, 10);
  scene.add(directional);
  scene.add(new THREE.AmbientLight(0x446688, 0.5));

  gpuCompute = new GPUComputationRenderer(simSize, simSize, threeRenderer);
  const heightTexture = initHeightTexture(simSize);
  heightmapVariable = gpuCompute.addVariable(
    "heightmap",
    heightmapFragmentShader,
    heightTexture
  );
  gpuCompute.setVariableDependencies(heightmapVariable, [heightmapVariable]);
  heightmapVariable.material.uniforms["mousePos"] = {
    value: new THREE.Vector2(9999, 9999),
  };
  heightmapVariable.material.uniforms["mouseSize"] = { value: 0.15 };
  heightmapVariable.material.uniforms["viscosityConstant"] = { value: 0.98 };
  heightmapVariable.material.uniforms["heightCompensation"] = { value: 0 };
  const err = gpuCompute.init();
  if (err) {
    console.error(err);
  }

  const pluginCtx: MaterialPluginContext = {
    renderer: threeRenderer,
    scene,
    camera,
    updateTicker: (id, cb) => {
      renderer?.addEffect({
        name: id,
        attach() {},
        update: cb,
        detach() {},
      });
    },
    removeTicker: (id) => {
      renderer?.removeEffectByName(id);
    },
  };
  pluginContext = pluginCtx;

  const geometry = new THREE.PlaneGeometry(
    waterBounds,
    waterBounds,
    simSize - 1,
    simSize - 1
  );

  const waterMaterialInstance = new MeshWaterMaterial({
    transparent: false,
    color: 0x3366ff,
  });
  waterMaterialInstance.attachPluginContext(pluginCtx);
  waterMaterialInstance.metadata.foamWidth = foamWidth.value;
  waterMaterialInstance.metadata.glowIntensity = glowIntensity.value;
  waterMaterialInstance.rainStrength = rainStrength.value;
  waterMaterialInstance.setHeightmap(
    gpuCompute.getCurrentRenderTarget(heightmapVariable).texture,
    0.5,
    simSize,
    simSize
  );
  waterMaterial = waterMaterialInstance;

  waterMesh = new THREE.Mesh(geometry, waterMaterialInstance);
  waterMesh.rotation.x = -Math.PI / 2;
  waterMesh.position.y = 0;
  scene.add(waterMesh);

  const helper = new THREE.Mesh(
    new THREE.PlaneGeometry(waterBounds, waterBounds, 1, 1),
    new THREE.MeshBasicMaterial({ visible: false })
  );
  helper.rotation.x = -Math.PI / 2;
  helper.position.y = 0.01;
  scene.add(helper);

  const pointerState = {
    dragging: false,
    point: new THREE.Vector2(9999, 9999),
  };

  const dom = renderer.getCanvas();
  dom.style.touchAction = "none";
  dom.addEventListener("pointermove", (event) => {
    const rect = dom.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1
    );
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, camera);
    const hit = raycaster.intersectObject(helper);
    if (hit.length > 0) {
      const hitPoint = hit[0].point;
      pointerState.point.set(hitPoint.x, hitPoint.z);
      pointerState.dragging = true;
    } else {
      pointerState.dragging = false;
    }
  });
  dom.addEventListener("pointerdown", () => {
    pointerState.dragging = true;
  });
  dom.addEventListener("pointerup", () => {
    pointerState.dragging = false;
  });
  dom.addEventListener("pointerleave", () => {
    pointerState.dragging = false;
  });

  renderer.addEffect({
    name: "water-sim",
    attach() {},
    update(deltaSeconds: number) {
      if (!gpuCompute || !heightmapVariable || !waterMaterial) return;
      if (pointerState.dragging) {
        heightmapVariable.material.uniforms["mousePos"].value.set(
          pointerState.point.x,
          pointerState.point.y
        );
      } else {
        heightmapVariable.material.uniforms["mousePos"].value.set(9999, 9999);
      }
      heightmapVariable.material.uniforms["deltaTime"].value = deltaSeconds;
      gpuCompute.compute();
      const target = gpuCompute.getCurrentRenderTarget(heightmapVariable);
      waterMaterial.setHeightmap(target.texture, 0.5, simSize, simSize);
    },
    detach() {},
  });

  renderer.start();
});

onBeforeUnmount(() => {
  renderer?.dispose();
  renderer = null;
  gpuCompute?.dispose();
  gpuCompute = null;
  waterMesh = null;
});

watch(foamWidth, (value) => {
  waterMaterial && (waterMaterial.metadata.foamWidth = value);
});

watch(glowIntensity, (value) => {
  waterMaterial && (waterMaterial.metadata.glowIntensity = value);
});

watch(rainStrength, (value) => {
  if (waterMaterial) {
    waterMaterial.rainStrength = value;
  }
});

function initHeightTexture(size: number) {
  const texture = gpuCompute!.createTexture();
  const simplex = new SimplexNoise();
  const data = texture.image.data as Float32Array;
  let offset = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const frequency = 0.08;
      const amplitude = 0.4;
      const h = simplex.noise(x * frequency, y * frequency) * amplitude;
      data[offset + 0] = h;
      data[offset + 1] = h;
      data[offset + 2] = 0;
      data[offset + 3] = 1;
      offset += 4;
    }
  }
  return texture;
}

const heightmapFragmentShader = `
  #include <common>
  uniform vec2 mousePos;
  uniform float mouseSize;
  uniform float viscosityConstant;
  uniform float heightCompensation;
  uniform float deltaTime;
  void main() {
    vec2 cellSize = 1.0 / resolution.xy;
    vec2 uv = gl_FragCoord.xy * cellSize;
    vec4 heightmapValue = texture2D(heightmap, uv);
    vec4 north = texture2D(heightmap, uv + vec2(0.0, cellSize.y));
    vec4 south = texture2D(heightmap, uv + vec2(0.0, -cellSize.y));
    vec4 east = texture2D(heightmap, uv + vec2(cellSize.x, 0.0));
    vec4 west = texture2D(heightmap, uv + vec2(-cellSize.x, 0.0));
    float newHeight = ((north.x + south.x + east.x + west.x) * 0.5 - heightmapValue.y) * viscosityConstant;
    vec2 mouseDelta = (uv * ${waterBounds.toFixed(1)} - mousePos);
    float mouseDist = length(mouseDelta);
    float impulse = exp(-mouseDist * mouseDist * 0.25) * mouseSize;
    if (mousePos.x < 9998.0) {
      newHeight += impulse;
    }
    heightmapValue.y = heightmapValue.x;
    heightmapValue.x = mix(heightmapValue.x, newHeight, deltaTime * 60.0);
    gl_FragColor = heightmapValue;
  }
`;
</script>

<style scoped>
.scene-container {
  width: 100vw;
  height: 100vh;
  overflow: hidden;
}

.panel {
  position: absolute;
  top: 12px;
  left: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  background: rgba(0, 0, 0, 0.55);
  color: #e2f0ff;
  font-size: 14px;
  border-radius: 8px;
  backdrop-filter: blur(8px);
}

.panel label {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.panel input[type="range"] {
  width: 200px;
}
</style>
