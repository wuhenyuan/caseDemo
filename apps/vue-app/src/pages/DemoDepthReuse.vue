<template>
  <div class="viewport">
    <div ref="containerRef" class="canvas"></div>
    <div class="hud">
      <div class="status">
        <span>WebGL 2:</span>
        <strong>{{ webgl2Supported ? "available" : "unavailable" }}</strong>
      </div>
      <div class="status">
        <span>Depth sharing:</span>
        <strong>{{ depthShareEnabled ? "enabled" : "disabled" }}</strong>
      </div>
      <button class="toggle" @click="toggleDepthSharing">
        {{ depthShareEnabled ? "禁用" : "启用" }}深度复用
      </button>
      <p>
        This demo renders the main scene to a render target, then reuses its
        depth attachment when rendering the bloom layer. Without the shared
        depth buffer, the glow would bleed through the rotating blocker.
      </p>
      <div class="controls">
        <label>
          球体速度
          <input
            type="range"
            min="0"
            max="1"
            step="0.01"
            v-model.number="sphereSpeed"
          />
          <span>{{ sphereSpeed.toFixed(2) }}</span>
        </label>
        <label>
          方块速度
          <input
            type="range"
            min="0"
            max="1"
            step="0.01"
            v-model.number="blockerSpeed"
          />
          <span>{{ blockerSpeed.toFixed(2) }}</span>
        </label>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import * as THREE from "three";

const containerRef = ref<HTMLElement | null>(null);
const webgl2Supported = ref(true);
const depthShareEnabled = ref(true);

const sphereSpeed = ref(0.5);
const blockerSpeed = ref(0.18);

let renderer: THREE.WebGLRenderer | null = null;
let camera: THREE.PerspectiveCamera;
let mainScene: THREE.Scene;
let bloomScene: THREE.Scene;
let compositeScene: THREE.Scene;
let compositeCamera: THREE.OrthographicCamera;
let compositeMaterial: THREE.ShaderMaterial;

let mainRenderTarget: THREE.WebGLRenderTarget | null = null;
let bloomRenderTarget: THREE.WebGLRenderTarget | null = null;

let glowMeshMain: THREE.Mesh | null = null;
let glowMeshBloom: THREE.Mesh | null = null;
let blockerMesh: THREE.Mesh | null = null;

let animationActive = false;

onMounted(() => {
  if (!containerRef.value) return;

  renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.autoClear = false;
  renderer.setPixelRatio(window.devicePixelRatio);

  const gl = renderer.getContext();
  const isWebGL2 =
    typeof WebGL2RenderingContext !== "undefined" &&
    gl instanceof WebGL2RenderingContext;
  webgl2Supported.value = isWebGL2;

  const { clientWidth, clientHeight } = containerRef.value;
  renderer.setSize(clientWidth, clientHeight, false);
  containerRef.value.appendChild(renderer.domElement);

  if (!isWebGL2) {
    console.warn("WebGL2 is required for depth texture sharing demo.");
    return;
  }

  setupScene();
  setupPost();
  resizeTargets();

  window.addEventListener("resize", onWindowResize);
  renderer.setAnimationLoop(renderFrame);
  animationActive = true;
});

onBeforeUnmount(() => {
  window.removeEventListener("resize", onWindowResize);
  if (renderer) {
    if (animationActive) renderer.setAnimationLoop(null);
    renderer.dispose();
    if (renderer.domElement.parentNode) {
      renderer.domElement.parentNode.removeChild(renderer.domElement);
    }
  }

  disposeRenderTargets();
  disposeScene();

  renderer = null;
});

function setupScene() {
  mainScene = new THREE.Scene();
  bloomScene = new THREE.Scene();

  mainScene.background = new THREE.Color(0x0f172a);

  camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
  camera.position.set(0, 2.5, 6);

  const ambient = new THREE.AmbientLight(0x6b7280, 0.35);
  mainScene.add(ambient);

  const hemi = new THREE.HemisphereLight(0xffffff, 0x080820, 1.2);
  mainScene.add(hemi);

  const dir = new THREE.DirectionalLight(0xffffff, 0.8);
  dir.position.set(3, 5, 2);
  mainScene.add(dir);

  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(12, 12),
    new THREE.MeshStandardMaterial({
      color: 0x1f2937,
      roughness: 0.8,
      metalness: 0.1,
    })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -1.5;
  floor.receiveShadow = true;
  mainScene.add(floor);

  blockerMesh = new THREE.Mesh(
    new THREE.BoxGeometry(1.4, 2.2, 0.4),
    new THREE.MeshStandardMaterial({
      color: 0x9ca3af,
      metalness: 0.15,
      roughness: 0.4,
      emissive: new THREE.Color(0x111827),
    })
  );
  blockerMesh.position.set(0, 0, 0);
  mainScene.add(blockerMesh);

  const glowGeometry = new THREE.SphereGeometry(0.6, 42, 32);

  glowMeshMain = new THREE.Mesh(
    glowGeometry,
    new THREE.MeshStandardMaterial({
      color: 0xeab308,
      emissive: 0xd97706,
      emissiveIntensity: 3.5,
    })
  );
  glowMeshMain.position.set(0, 0, -1.5);
  mainScene.add(glowMeshMain);

  glowMeshBloom = new THREE.Mesh(
    glowGeometry,
    new THREE.MeshBasicMaterial({
      color: 0xffe166,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      transparent: true,
    })
  );
  glowMeshBloom.position.copy(glowMeshMain.position);
  glowMeshBloom.scale.setScalar(1.65);
  bloomScene.add(glowMeshBloom);

  updateBloomDepthState();

  const axes = new THREE.AxesHelper(2.5);
  axes.visible = false;
  mainScene.add(axes);
}

function setupPost() {
  compositeScene = new THREE.Scene();
  compositeCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  compositeMaterial = new THREE.ShaderMaterial({
    uniforms: {
      baseTexture: { value: null },
      bloomTexture: { value: null },
      bloomBoost: { value: 1.8 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: `
      varying vec2 vUv;
      uniform sampler2D baseTexture;
      uniform sampler2D bloomTexture;
      uniform float bloomBoost;
      void main() {
        vec3 baseColor = texture2D(baseTexture, vUv).rgb;
        vec3 bloomColor = texture2D(bloomTexture, vUv).rgb * bloomBoost;
        gl_FragColor = vec4(baseColor + bloomColor, 1.0);
      }
    `,
  });

  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), compositeMaterial);
  compositeScene.add(quad);
}

function disposeScene() {
  const disposeMesh = (mesh: THREE.Mesh | null) => {
    if (!mesh) return;
    mesh.geometry.dispose();
    const material = mesh.material;
    if (Array.isArray(material)) {
      material.forEach((m) => m.dispose());
    } else {
      material.dispose();
    }
  };

  disposeMesh(glowMeshMain);
  disposeMesh(glowMeshBloom);
  disposeMesh(blockerMesh);

  glowMeshMain = null;
  glowMeshBloom = null;
  blockerMesh = null;
}

function disposeRenderTargets() {
  if (mainRenderTarget) {
    mainRenderTarget.dispose();
    mainRenderTarget.depthTexture?.dispose();
    mainRenderTarget = null;
  }
  if (bloomRenderTarget) {
    bloomRenderTarget.dispose();
    bloomRenderTarget = null;
  }
}

function resizeTargets() {
  if (!renderer || !containerRef.value) return;

  const width = containerRef.value.clientWidth;
  const height = containerRef.value.clientHeight;
  if (width === 0 || height === 0) return;

  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();

  disposeRenderTargets();

  mainRenderTarget = new THREE.WebGLRenderTarget(width, height, {
    depthBuffer: true,
    stencilBuffer: false,
  });
  mainRenderTarget.texture.name = "MainRT";
  mainRenderTarget.texture.colorSpace = THREE.SRGBColorSpace;
  mainRenderTarget.depthTexture = new THREE.DepthTexture(width, height);
  mainRenderTarget.depthTexture.format = THREE.DepthFormat;
  mainRenderTarget.depthTexture.type = THREE.UnsignedShortType;

  bloomRenderTarget = new THREE.WebGLRenderTarget(width, height, {
    depthBuffer: false,
    stencilBuffer: false,
  });
  bloomRenderTarget.texture.name = "BloomRT";
  bloomRenderTarget.texture.colorSpace = THREE.SRGBColorSpace;
  bloomRenderTarget.depthBuffer = true;
  bloomRenderTarget.depthTexture = mainRenderTarget.depthTexture;

  compositeMaterial.uniforms.baseTexture.value = mainRenderTarget.texture;
  compositeMaterial.uniforms.bloomTexture.value = bloomRenderTarget.texture;

  updateBloomDepthState();
}

function onWindowResize() {
  if (!renderer || !webgl2Supported.value) return;
  resizeTargets();
}

const tmpVector = new THREE.Vector3();
let elapsed = 0;
let previousTime = 0;

function renderFrame(timeMS: number) {
  if (!renderer || !mainRenderTarget || !bloomRenderTarget) return;

  const timeSeconds = timeMS * 0.001;
  if (previousTime === 0) {
    previousTime = timeSeconds;
  }
  const deltaSeconds = Math.max(0, timeSeconds - previousTime);
  previousTime = timeSeconds;
  elapsed += deltaSeconds;

  if (glowMeshMain && glowMeshBloom && blockerMesh) {
    const orbitRadius = 2.3;
    const orbitY = Math.sin(elapsed * (sphereSpeed.value * 0.82 + 0.02)) * 0.6;
    tmpVector.set(
      Math.sin(elapsed * (sphereSpeed.value + 0.03)) * orbitRadius,
      orbitY,
      Math.cos(elapsed * (sphereSpeed.value + 0.03)) * orbitRadius - 1.6
    );
    glowMeshMain.position.copy(tmpVector);
    glowMeshBloom.position.copy(tmpVector);

    const blockerFactor = blockerSpeed.value * 0.8 + 0.05;
    blockerMesh.rotation.y = elapsed * blockerFactor;
    blockerMesh.rotation.x = Math.sin(elapsed * blockerFactor * 0.65) * 0.1;
  }

  renderer.setRenderTarget(mainRenderTarget);
  renderer.clear(true, true, false);
  renderer.render(mainScene, camera);

  renderer.setRenderTarget(bloomRenderTarget);
  renderer.clear(true, false, false);

  renderer.state.buffers.depth.setTest(depthShareEnabled.value);

  renderer.render(bloomScene, camera);

  renderer.setRenderTarget(null);
  renderer.clear(true, true, false);
  renderer.render(compositeScene, compositeCamera);
}

function toggleDepthSharing() {
  depthShareEnabled.value = !depthShareEnabled.value;
  updateBloomDepthState();

  const properties = (renderer as any)?.properties;
  const bloomProps = properties?.get(bloomRenderTarget);
  if (bloomProps) {
    bloomProps.__needsDepthAttachment = true;
  }
}

function updateBloomDepthState() {
  const material = glowMeshBloom?.material as
    | THREE.MeshBasicMaterial
    | undefined;
  if (!material) return;
  material.depthTest = depthShareEnabled.value;
  material.needsUpdate = true;
}
</script>

<style scoped>
.viewport {
  position: relative;
  width: 100vw;
  height: 100vh;
  overflow: hidden;
  background: #0f172a;
  color: #cbd5f5;
  font-family: "Segoe UI", sans-serif;
}

.canvas {
  width: 100%;
  height: 100%;
}

.hud {
  position: absolute;
  top: 16px;
  left: 16px;
  max-width: 320px;
  background: rgba(15, 23, 42, 0.72);
  border: 1px solid rgba(148, 163, 184, 0.35);
  border-radius: 8px;
  padding: 12px 16px;
  box-shadow: 0 12px 30px rgba(15, 23, 42, 0.25);
}

.status {
  display: flex;
  gap: 8px;
  font-size: 14px;
  margin-bottom: 6px;
  align-items: baseline;
}

.status strong {
  font-size: 14px;
  color: #facc15;
}

.hud p {
  font-size: 12px;
  line-height: 1.45;
  margin: 8px 0 0;
  color: #e2e8f0;
}

.controls {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 12px;
}

.controls label {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
}

.controls input[type="range"] {
  width: 160px;
}
</style>
