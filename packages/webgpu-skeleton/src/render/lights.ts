export interface DirectionalLight {
  direction: Float32Array; // xyz
  color: Float32Array; // rgb, linear
  intensity: number;
}

export interface LightGPU {
  buffer: GPUBuffer;
  count: number;
}

/**
 * 上传简化的平行光数组。
 * 布局：
 * struct DirLight { dir: vec4<f32>; color: vec4<f32>; intensity: f32; padding[3]; }
 */
export function uploadDirectionalLights(
  device: GPUDevice,
  lights: DirectionalLight[],
): LightGPU {
  const stride = 4 * 4 + 4 * 4 + 4 * 4; // 3xvec4
  const ab = new ArrayBuffer(lights.length * stride);
  const f32 = new Float32Array(ab);
  lights.forEach((l, idx) => {
    const base = (idx * stride) / 4;
    f32.set([l.direction[0], l.direction[1], l.direction[2], 0], base + 0);
    f32.set([l.color[0], l.color[1], l.color[2], l.intensity], base + 4);
  });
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
