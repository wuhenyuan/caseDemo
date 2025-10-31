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
    <label>
      水流速度
      <input
        type="range"
        min="0"
        max="0.02"
        step="0.0005"
        v-model.number="flowSpeed"
      />
    </label>
    <label>
      雨滴速度
      <input
        type="range"
        min="0"
        max="0.01"
        step="0.0005"
        v-model.number="ripplingSpeed"
      />
    </label>
  </div>
</template>

<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, watch } from "vue";
import * as THREE from "three";
import { ThreeRenderer } from "@three-sdk/ThreeRenderer";
import { MeshWaterMaterial } from "@three-sdk/materials/MeshWaterMaterial";
import type { MaterialPluginContext } from "@three-sdk/materialPlugin";
import { WaterFlowPlugin } from "@three-sdk/materialPlugin/WaterFlow";
import { WaterRipplingPlugin } from "@three-sdk/materialPlugin/WaterRippling";

const containerRef = ref<HTMLElement | null>(null);

const foamWidth = ref(0.4);
const glowIntensity = ref(1.2);
const rainStrength = ref(0.4);
const flowSpeed = ref(0.004);
const ripplingSpeed = ref(0.003);

let renderer: ThreeRenderer | null = null;
let waterMaterial: MeshWaterMaterial | null = null;

const WATER_SIZE = 40;

onMounted(() => {
  if (!containerRef.value) return;

  renderer = new ThreeRenderer();
  renderer.mount(containerRef.value);

  const scene = renderer.getScene();
  const threeRenderer = renderer.getWebGLRenderer();
  const camera = renderer.getCamera();
  camera.position.set(0, 10, 16);
  camera.lookAt(0, 0, 0);

  scene.add(new THREE.AmbientLight(0x445566, 0.6));
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(8, 12, 6);
  scene.add(sun);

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
    removeTicker: (id) => renderer?.removeEffectByName(id),
  };

  waterMaterial = new MeshWaterMaterial({ color: 0x1f3cff });
  waterMaterial.attachPluginContext(pluginCtx);
  waterMaterial.metadata.foamWidth = foamWidth.value;
  waterMaterial.metadata.glowIntensity = glowIntensity.value;
  waterMaterial.rainStrength = rainStrength.value;

  window.water = waterMaterial;

  const plane = new THREE.Mesh(
    new THREE.PlaneGeometry(WATER_SIZE, WATER_SIZE, 64, 64),
    waterMaterial
  );
  plane.rotation.x = -Math.PI / 2;
  scene.add(plane);

  renderer.addEffect({
    name: "water-demo-time",
    attach() {},
    update(delta) {
      if (!waterMaterial) return;
      waterMaterial.secondsSinceCreated += delta;
      const manager = waterMaterial.userData.pluginManager;
      const flow = manager?.getPluginByType<WaterFlowPlugin>(
        WaterFlowPlugin.type
      );
      const ripple = manager?.getPluginByType<WaterRipplingPlugin>(
        WaterRipplingPlugin.type
      );
      if (flow) flow.setSpeed(flowSpeed.value);
      if (ripple) ripple.setSpeed(ripplingSpeed.value);
    },
    detach() {},
  });

  renderer.start();
});

onBeforeUnmount(() => {
  if (renderer) {
    renderer.removeEffectByName("water-demo-time");
    renderer.dispose();
  }
  renderer = null;
  waterMaterial = null;
});

watch(foamWidth, (value) => {
  if (waterMaterial) waterMaterial.metadata.foamWidth = value;
});

watch(glowIntensity, (value) => {
  if (waterMaterial) waterMaterial.metadata.glowIntensity = value;
});

watch(rainStrength, (value) => {
  if (waterMaterial) waterMaterial.rainStrength = value;
});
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
  width: 220px;
}
</style>
