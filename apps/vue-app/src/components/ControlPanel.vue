<template>
  <div class="panel">
    <div class="row">
      <label>Backend</label>
      <select v-model="localBackend" @change="onBackendChange">
        <option value="three">Three</option>
        <option value="babylon" disabled>Babylon (coming)</option>
        <option value="webgl" disabled>WebGL (coming)</option>
        <option value="webgpu" disabled>WebGPU (coming)</option>
      </select>
    </div>
    <div class="row">
      <label>
        <input type="checkbox" v-model="spinEnabled" @change="emitToggleSpin" />
        SpinEffect
      </label>
    </div>
    <div class="row">
      <label>
        <input
          type="checkbox"
          v-model="orbitEnabled"
          @change="emitToggleOrbit"
        />
        OrbitControls
      </label>
    </div>
    <div class="row" v-if="spinEnabled">
      <label>Speed X</label>
      <input
        type="range"
        min="-3"
        max="3"
        step="0.1"
        v-model.number="speedX"
        @input="emitSpinUpdate"
      />
      <span>{{ speedX.toFixed(1) }}</span>
    </div>
    <div class="row" v-if="spinEnabled">
      <label>Speed Y</label>
      <input
        type="range"
        min="-3"
        max="3"
        step="0.1"
        v-model.number="speedY"
        @input="emitSpinUpdate"
      />
      <span>{{ speedY.toFixed(1) }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from "vue";

const props = defineProps<{
  backend: string;
  spin: { enabled: boolean; speedX: number; speedY: number };
  orbit?: { enabled: boolean };
}>();
const emit = defineEmits<{
  (e: "change-backend", value: string): void;
  (e: "toggle-spin", value: boolean): void;
  (e: "update-spin", value: { speedX: number; speedY: number }): void;
  (e: "toggle-orbit", value: boolean): void;
}>();

const localBackend = ref(props.backend);
const spinEnabled = ref(props.spin.enabled);
const speedX = ref(props.spin.speedX);
const speedY = ref(props.spin.speedY);
const orbitEnabled = ref(props.orbit?.enabled ?? false);

watch(
  () => props.backend,
  (v) => (localBackend.value = v)
);
watch(
  () => props.spin.enabled,
  (v) => (spinEnabled.value = v)
);
watch(
  () => props.spin.speedX,
  (v) => (speedX.value = v)
);
watch(
  () => props.spin.speedY,
  (v) => (speedY.value = v)
);
watch(
  () => props.orbit?.enabled,
  (v) => (orbitEnabled.value = !!v)
);

function onBackendChange() {
  emit("change-backend", localBackend.value);
}

function emitToggleSpin() {
  emit("toggle-spin", spinEnabled.value);
}

function emitSpinUpdate() {
  emit("update-spin", { speedX: speedX.value, speedY: speedY.value });
}

function emitToggleOrbit() {
  emit("toggle-orbit", orbitEnabled.value);
}
</script>

<style scoped>
.panel {
  position: absolute;
  top: 12px;
  left: 12px;
  background: rgba(32, 33, 36, 0.9);
  color: #fff;
  padding: 10px 12px;
  border-radius: 8px;
  font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto,
    Helvetica, Arial, "Apple Color Emoji", "Segoe UI Emoji";
  font-size: 14px;
  min-width: 220px;
}
.row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 8px 0;
}
label {
  width: 84px;
}
select,
input[type="range"] {
  flex: 1;
}
</style>
