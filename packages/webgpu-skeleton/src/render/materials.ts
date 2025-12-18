export interface PbrMaterial {
  baseColorFactor: Float32Array; // vec4
  emissiveFactor: Float32Array; // vec3
  metallicFactor: number;
  roughnessFactor: number;
  occlusionStrength: number;
  baseColorTexture?: number; // 索引到贴图表
  metallicRoughnessTexture?: number;
  normalTexture?: number;
  emissiveTexture?: number;
  occlusionTexture?: number;
}

export interface MaterialGPU {
  buffer: GPUBuffer;
  count: number;
}

/**
 * 将 PBR 材质上传为结构化 storage buffer。
 * 结构：
 * struct Material {
 *   baseColorFactor: vec4<f32>;
 *   emissiveFactor: vec4<f32>;
 *   metallicRoughnessOcclusion: vec4<f32>; // x=metallic, y=roughness, z=occlusion, w=unused
 *   texIndices: vec4<u32>; // baseColor, mr, normal, emissive
 *   texIndices2: vec4<u32>; // occlusion, unused...
 * };
 */
export function uploadMaterials(device: GPUDevice, materials: PbrMaterial[]): MaterialGPU {
  const stride = 4 * 4 * 2 + 4 * 4 * 2; // 两个vec4f + 两个vec4u32 = 64 bytes
  const arrayBuffer = new ArrayBuffer(materials.length * stride);
  const f32 = new Float32Array(arrayBuffer);
  const u32 = new Uint32Array(arrayBuffer);

  materials.forEach((m, idx) => {
    const base = (idx * stride) / 4; // float index
    f32.set(m.baseColorFactor, base + 0);
    f32.set([m.emissiveFactor[0], m.emissiveFactor[1], m.emissiveFactor[2], 0], base + 4);
    f32.set(
      [m.metallicFactor, m.roughnessFactor, m.occlusionStrength, 0],
      base + 8,
    );
    // tex indices pack
    const uBase = (idx * stride) / 4;
    u32[uBase + 12] = m.baseColorTexture ?? 0u;
    u32[uBase + 13] = m.metallicRoughnessTexture ?? 0u;
    u32[uBase + 14] = m.normalTexture ?? 0u;
    u32[uBase + 15] = m.emissiveTexture ?? 0u;
    u32[uBase + 16] = m.occlusionTexture ?? 0u;
  });

  const buffer = device.createBuffer({
    label: "materials",
    size: arrayBuffer.byteLength,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    mappedAtCreation: true,
  });
  new Uint8Array(buffer.getMappedRange()).set(new Uint8Array(arrayBuffer));
  buffer.unmap();

  return { buffer, count: materials.length };
}

/**
 * 创建一个 1x1 纯色纹理，可用作占位。
 */
export function createSolidTexture(
  device: GPUDevice,
  color: [number, number, number, number],
): GPUTexture {
  const tex = device.createTexture({
    size: [1, 1],
    format: "rgba8unorm",
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  const data = new Uint8Array([
    Math.round(color[0] * 255),
    Math.round(color[1] * 255),
    Math.round(color[2] * 255),
    Math.round(color[3] * 255),
  ]);
  device.queue.writeTexture({ texture: tex }, data, { bytesPerRow: 4 }, { width: 1, height: 1 });
  return tex;
}
