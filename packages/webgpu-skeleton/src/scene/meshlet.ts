import { MeshData, MeshletSource } from "./types.js";

/**
 * 简易 meshlet 构建：按固定上限切分三角形，每个 meshlet 最多 maxTris。
 * 主要用于示例/测试，真实项目可使用 meshopt 等离线工具。
 */
export function buildTrivialMeshlets(mesh: MeshData, maxTris = 64): MeshletSource {
  const triCount = mesh.indices.length / 3;
  const meshletCount = Math.ceil(triCount / maxTris);

  const triangles = new Uint32Array(meshletCount * maxTris);
  triangles.fill(0xffffffff); // 无效填充

  const bounds = new Float32Array(meshletCount * 6);
  const lookup = new Uint32Array(2); // 单 mesh 场景：offset=0, count=meshletCount
  lookup[0] = 0;
  lookup[1] = meshletCount;

  for (let mi = 0; mi < meshletCount; mi++) {
    const triStart = mi * maxTris;
    const triEnd = Math.min(triStart + maxTris, triCount);
    for (let t = triStart; t < triEnd; t++) {
      triangles[mi * maxTris + (t - triStart)] = t; // 记录三角形索引
    }

    // 计算 meshlet 包围盒（模型空间）
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let minZ = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    let maxZ = Number.NEGATIVE_INFINITY;
    for (let t = triStart; t < triEnd; t++) {
      const i0 = mesh.indices[t * 3 + 0] * 3;
      const i1 = mesh.indices[t * 3 + 1] * 3;
      const i2 = mesh.indices[t * 3 + 2] * 3;
      const vx = mesh.vertices;
      updateBounds(vx[i0], vx[i0 + 1], vx[i0 + 2]);
      updateBounds(vx[i1], vx[i1 + 1], vx[i1 + 2]);
      updateBounds(vx[i2], vx[i2 + 1], vx[i2 + 2]);
    }
    bounds[mi * 6 + 0] = minX;
    bounds[mi * 6 + 1] = minY;
    bounds[mi * 6 + 2] = minZ;
    bounds[mi * 6 + 3] = maxX;
    bounds[mi * 6 + 4] = maxY;
    bounds[mi * 6 + 5] = maxZ;

    function updateBounds(x: number, y: number, z: number) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }
  }

  return {
    triangles,
    bounds,
    lookup,
    meshletCount,
    maxTrianglesPerMeshlet: maxTris,
  };
}
