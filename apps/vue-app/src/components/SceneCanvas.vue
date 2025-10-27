<template>
  <div ref="containerRef" class="scene-container"></div>
</template>

<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, watch } from "vue";
import { ThreeRenderer } from "@three-sdk/ThreeRenderer";
import { EffectRegistry } from "@core/effects/EffectRegistry";
import {
  registerThreeSpinEffect,
  SpinEffect,
} from "@three-sdk/effects/SpinEffect";
import { OrbitControlsController } from "@three-sdk/controllers/OrbitControlsController";
import { SimpleRenderGraph, ClearPass, ScenePass } from "@three-sdk";

const props = defineProps<{
  backend: "three";
  effects: { spin: { enabled: boolean; speedX: number; speedY: number } };
  orbit?: { enabled: boolean };
}>();

const containerRef = ref<HTMLElement | null>(null);
let renderer: ThreeRenderer | null = null;
const registry = new EffectRegistry();
let spinInstance: SpinEffect | null = null;
let orbitController: OrbitControlsController | null = null;

function mountEffects() {
  if (!renderer) return;
  renderer.clearEffects();
  if (props.effects.spin.enabled) {
    // register factory bound to current scene
    registerThreeSpinEffect(
      registry,
      renderer.getScene(),
      props.effects.spin.speedX,
      props.effects.spin.speedY
    );
    spinInstance = registry.create("three", "spin") as SpinEffect | null;
    if (spinInstance) renderer.addEffect(spinInstance);
  }
}

function updateSpinSpeed() {
  if (spinInstance) {
    spinInstance.setSpeed(props.effects.spin.speedX, props.effects.spin.speedY);
  }
}

function mountController() {
  if (!renderer) return;
  if (props.orbit?.enabled) {
    orbitController = new OrbitControlsController(
      renderer.getCamera(),
      renderer.getCanvas()
    );
    renderer.setController(orbitController);
  } else {
    renderer.setController(null);
    orbitController = null;
  }
}

function handleResize() {
  if (!containerRef.value || !renderer) return;
  const { clientWidth, clientHeight } = containerRef.value;
  renderer.resize(clientWidth, clientHeight);
}

onMounted(() => {
  if (!containerRef.value) return;
  renderer = new ThreeRenderer();
  renderer.mount(containerRef.value);
  // setup a minimal render graph: clear + scene
  const graph = new SimpleRenderGraph();
  graph.addPass(new ClearPass(0x202124));
  graph.addPass(new ScenePass());
  graph.compile();
  renderer.setRenderGraph(graph);
  mountEffects();
  mountController();
  renderer.start();
  handleResize();
  window.addEventListener("resize", handleResize);
});

onBeforeUnmount(() => {
  window.removeEventListener("resize", handleResize);
  renderer?.dispose();
  renderer = null;
});

watch(
  () => props.effects.spin.enabled,
  () => mountEffects()
);
watch(
  () => [props.effects.spin.speedX, props.effects.spin.speedY],
  () => updateSpinSpeed()
);
watch(
  () => props.orbit?.enabled,
  () => mountController()
);
</script>

<style scoped>
.scene-container {
  width: 100vw;
  height: 100vh;
  overflow: hidden;
}
</style>
