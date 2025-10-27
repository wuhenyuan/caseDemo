<template>
  <div ref="containerRef" class="scene-container"></div>
</template>

<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from "vue";
import * as THREE from "three";
import { ThreeRenderer } from "@three-sdk/ThreeRenderer";
import { GPUComputationRenderer } from "three/addons/misc/GPUComputationRenderer.js";
import type { IEffect } from "@core/effects/IEffect";

const containerRef = ref<HTMLElement | null>(null);
let renderer: ThreeRenderer | null = null;

onMounted(() => {
  if (!containerRef.value) return;
  renderer = new ThreeRenderer();
  renderer.mount(containerRef.value);

  const scene = renderer.getScene();

  // Lights (renderer already has some, keep surface visible)

  // GPGPU heightfield setup
  const simSize = 128;
  const gpu = new GPUComputationRenderer(
    simSize,
    simSize,
    renderer.getWebGLRenderer()
  );
  const initTex = gpu.createTexture();
  // initialize height to 0
  for (let i = 0; i < initTex.image.data.length; i += 4) {
    initTex.image.data[i] = 0; // R: height
    initTex.image.data[i + 1] = 0; // G
    initTex.image.data[i + 2] = 0; // B
    initTex.image.data[i + 3] = 1; // A
  }

  const computeShader = `
    uniform sampler2D heightmap;
    uniform vec2 texelSize;
    uniform vec2 mousePos;      // in [0,1]
    uniform float mouseSize;    // amplitude
    uniform float viscosity;
    uniform float deltaTime;
    varying vec2 vUv;

    float h(vec2 uv){ return texture2D(heightmap, uv).r; }

    void main(){
      float c = h(vUv);
      float u = h(vUv + vec2(0.0, texelSize.y));
      float d = h(vUv - vec2(0.0, texelSize.y));
      float l = h(vUv - vec2(texelSize.x, 0.0));
      float r = h(vUv + vec2(texelSize.x, 0.0));
      float lap = (u + d + l + r - 4.0 * c);
      float height = c + lap * 0.98 - c * viscosity * deltaTime;
      // ripple from mouse
      float dist = length(vUv - mousePos);
      height += exp(-dist*dist*800.0) * mouseSize;
      gl_FragColor = vec4(height, 0.0, 0.0, 1.0);
    }
  `;

  const heightVar = gpu.addVariable("heightmap", computeShader, initTex);
  gpu.setVariableDependencies(heightVar, [heightVar]);
  heightVar.material.uniforms.texelSize = {
    value: new THREE.Vector2(1 / simSize, 1 / simSize),
  };
  heightVar.material.uniforms.mousePos = { value: new THREE.Vector2(-10, -10) };
  heightVar.material.uniforms.mouseSize = { value: 0.0 };
  heightVar.material.uniforms.viscosity = { value: 0.03 };
  heightVar.material.uniforms.deltaTime = { value: 0.016 };
  const err = gpu.init();
  if (err) console.error(err);

  // Water surface material using height texture displacement
  const waterMat = new THREE.ShaderMaterial({
    uniforms: {
      heightTexture: { value: gpu.getCurrentRenderTarget(heightVar).texture },
      elevationScale: { value: 0.4 },
      baseColor: { value: new THREE.Color(0x3377ff) },
      texelSize: { value: new THREE.Vector2(1 / simSize, 1 / simSize) },
    },
    vertexShader: `
      uniform sampler2D heightTexture;
      uniform float elevationScale;
      varying vec2 vUv;
      varying float vHeight;
      void main(){
        vUv = uv;
        float h = texture2D(heightTexture, uv).r;
        vHeight = h;
        vec3 p = position;
        p.y += h * elevationScale;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 baseColor;
      varying float vHeight;
      varying vec2 vUv;
      void main(){
        vec3 c = baseColor * (0.7 + 0.3 * smoothstep(-0.1, 0.2, vHeight));
        gl_FragColor = vec4(c, 1.0);
      }
    `,
    side: THREE.DoubleSide,
  });

  const plane = new THREE.Mesh(
    new THREE.PlaneGeometry(10, 10, 256, 256),
    waterMat
  );
  plane.rotation.x = -Math.PI / 2;
  scene.add(plane);

  // Pointer ripple
  const canvas = renderer.getCanvas();
  function setMouseFromEvent(e: PointerEvent) {
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width;
    const y = (e.clientY - rect.top) / rect.height;
    // plane is full canvas; invert y for UV space
    heightVar.material.uniforms.mousePos.value.set(x, 1.0 - y);
    heightVar.material.uniforms.mouseSize.value = Math.max(
      0.15,
      heightVar.material.uniforms.mouseSize.value
    );
  }
  canvas.addEventListener("pointermove", setMouseFromEvent);
  canvas.addEventListener("pointerdown", setMouseFromEvent);

  // Update loop via effect
  class WaterEffect implements IEffect {
    readonly name = "water";
    attach(): void {}
    update(deltaSeconds: number): void {
      heightVar.material.uniforms.deltaTime.value = deltaSeconds;
      // decay mouse influence
      heightVar.material.uniforms.mouseSize.value *= 0.97;
      gpu.compute();
      waterMat.uniforms.heightTexture.value =
        gpu.getCurrentRenderTarget(heightVar).texture;
    }
    detach(): void {}
  }
  renderer.addEffect(new WaterEffect());

  renderer.start();
});

onBeforeUnmount(() => {
  renderer?.dispose();
  renderer = null;
});
</script>

<style scoped>
.scene-container {
  width: 100vw;
  height: 100vh;
}
</style>
