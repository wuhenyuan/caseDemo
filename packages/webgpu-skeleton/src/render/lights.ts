export interface DirectionalLight {
  direction: Float32Array; // xyz
  color: Float32Array; // rgb, linear
  intensity: number;
}

export interface PointLight {
  position: Float32Array; // xyz
  color: Float32Array; // rgb, linear
  intensity: number;
  range: number;
}

export interface LightGPU {
  buffer: GPUBuffer;
  count: number;
}

/**
 * 上传简化的平行光数组。
 * 布局：
 * struct DirLight { dir: vec4<f32>; color_intensity: vec4<f32>; }
 */
export function uploadDirectionalLights(
  device: GPUDevice,
  lights: DirectionalLight[],
): LightGPU {
  const stride = 2 * 16; // 2xvec4
  const safeCount = Math.max(1, lights.length);
  const ab = new ArrayBuffer(safeCount * stride);
  const f32 = new Float32Array(ab);
  lights.forEach((l, idx) => {
    const base = (idx * stride) / 4;
    f32.set([l.direction[0], l.direction[1], l.direction[2], 0], base + 0);
    f32.set([l.color[0], l.color[1], l.color[2], l.intensity], base + 4);
  });
  if (lights.length === 0) {
    // 占位：避免 shader normalize(0) 产生 NaN
    f32.set([0, -1, 0, 0], 0);
    f32.set([0, 0, 0, 0], 4);
  }
  const buffer = device.createBuffer({
    label: "lights/directional",
    size: ab.byteLength,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    mappedAtCreation: true,
  });
  new Uint8Array(buffer.getMappedRange()).set(new Uint8Array(ab));
  buffer.unmap();
  return { buffer, count: lights.length };
}

/**
 * 上传点光源数组。
 * 布局：
 * struct PointLight { position_range: vec4<f32>; color_intensity: vec4<f32>; }
 */
export function uploadPointLights(
  device: GPUDevice,
  lights: PointLight[],
): LightGPU {
  const stride = 2 * 16; // 2xvec4
  const safeCount = Math.max(1, lights.length);
  const ab = new ArrayBuffer(safeCount * stride);
  const f32 = new Float32Array(ab);
  lights.forEach((l, idx) => {
    const base = (idx * stride) / 4;
    f32.set([l.position[0], l.position[1], l.position[2], l.range], base + 0);
    f32.set([l.color[0], l.color[1], l.color[2], l.intensity], base + 4);
  });
  if (lights.length === 0) {
    // 占位：不参与 clustered（count=0），避免意外使用时产生 NaN
    f32.set([1e9, 1e9, 1e9, 0], 0);
    f32.set([0, 0, 0, 0], 4);
  }
  const buffer = device.createBuffer({
    label: "lights/point",
    size: ab.byteLength,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    mappedAtCreation: true,
  });
  new Uint8Array(buffer.getMappedRange()).set(new Uint8Array(ab));
  buffer.unmap();
  return { buffer, count: lights.length };
}
