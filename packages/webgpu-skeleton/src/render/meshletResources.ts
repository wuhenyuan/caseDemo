import { MeshletSource } from "../scene/types.js";

export interface MeshletBuffers {
  meshletBounds: GPUBuffer;
  meshletData: GPUBuffer;
  meshletLookup: GPUBuffer;
  meshletCount: number;
  maxTrianglesPerMeshlet: number;
}

/**
 * 合并多个 meshletSource 为单一 GPU 缓冲，按 mesh 顺序生成 lookup。
 */
export function mergeMeshletSources(sources: MeshletSource[]): MeshletSource {
  let totalMeshlets = 0;
  let maxTris = 0;
  for (const s of sources) {
    totalMeshlets += s.meshletCount;
    maxTris = Math.max(maxTris, s.maxTrianglesPerMeshlet);
  }

  const triangles = new Uint32Array(totalMeshlets * maxTris);
  triangles.fill(0xffffffff);
  const bounds = new Float32Array(totalMeshlets * 6);
  const lookup = new Uint32Array(sources.length * 2);

  let meshletOffset = 0;
  sources.forEach((s, meshIdx) => {
    lookup[meshIdx * 2 + 0] = meshletOffset;
    lookup[meshIdx * 2 + 1] = s.meshletCount;

    // 拷贝 bounds
    bounds.set(s.bounds, meshletOffset * 6);

    // 拷贝 triangles（保持每 meshlet 固定 maxTris，对齐到全局 maxTris）
    for (let m = 0; m < s.meshletCount; m++) {
      const srcStart = m * s.maxTrianglesPerMeshlet;
      const dstStart = (meshletOffset + m) * maxTris;
      const count = s.maxTrianglesPerMeshlet;
      triangles.set(s.triangles.subarray(srcStart, srcStart + count), dstStart);
    }

    meshletOffset += s.meshletCount;
  });

  return {
    triangles,
    bounds,
    lookup,
    meshletCount: totalMeshlets,
    maxTrianglesPerMeshlet: maxTris,
  };
}

/**
 * 将 meshlet CPU 数据上传到 GPU。
 */
export function uploadMeshlets(device: GPUDevice, source: MeshletSource): MeshletBuffers {
  const meshletBounds = device.createBuffer({
    label: "meshlet/bounds",
    size: source.bounds.byteLength,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    mappedAtCreation: true,
  });
  new Float32Array(meshletBounds.getMappedRange()).set(source.bounds);
  meshletBounds.unmap();

  const meshletData = device.createBuffer({
    label: "meshlet/triangles",
    size: source.triangles.byteLength,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    mappedAtCreation: true,
  });
  new Uint32Array(meshletData.getMappedRange()).set(source.triangles);
  meshletData.unmap();

  const meshletLookup = device.createBuffer({
    label: "meshlet/lookup",
    size: source.lookup.byteLength,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    mappedAtCreation: true,
  });
  new Uint32Array(meshletLookup.getMappedRange()).set(source.lookup);
  meshletLookup.unmap();

  return {
    meshletBounds,
    meshletData,
    meshletLookup,
    meshletCount: source.meshletCount,
    maxTrianglesPerMeshlet: source.maxTrianglesPerMeshlet,
  };
}
