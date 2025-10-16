<template>
  <div class="app">
    <SceneCanvas :backend="backend" :effects="{ spin }" :orbit="orbit" />
    <ControlPanel
      :backend="backend"
      :spin="spin"
      :orbit="orbit"
      @change-backend="val => backend = val as any"
      @toggle-spin="val => spin.enabled = val as boolean"
      @update-spin="onUpdateSpin"
      @toggle-orbit="val => orbit.enabled = val as boolean"
    />
  </div>
</template>

<script setup lang="ts">
import { reactive, ref } from "vue";
import SceneCanvas from "./components/SceneCanvas.vue";
import ControlPanel from "./components/ControlPanel.vue";

const backend = ref<"three">("three");
const spin = reactive({ enabled: true, speedX: 0.6, speedY: 0.8 });
const orbit = reactive({ enabled: true });

function onUpdateSpin({ speedX, speedY }: { speedX: number; speedY: number }) {
  spin.speedX = speedX;
  spin.speedY = speedY;
}
</script>

<style>
html,
body,
#app,
.app {
  margin: 0;
  padding: 0;
  width: 100%;
  height: 100%;
}
</style>
