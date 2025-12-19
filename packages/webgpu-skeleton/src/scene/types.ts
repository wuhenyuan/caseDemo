export interface MeshData {
  /**
   * xyz per vertex, tightly packed.
   */
  vertices: Float32Array;
  /**
   * 可选：法线，长度与顶点一致（xyz 每顶点）。
   */
  normals?: Float32Array;
  /**
   * 可选：切线，长度与顶点一致（xyzw，每顶点）。
   */
  tangents?: Float32Array;
  /**
   * 可选：UV0，长度与顶点一致（uv，每顶点）。
   */
  uvs?: Float32Array;
  /**
   * 可选：UV1，长度与顶点一致（uv，每顶点）。
   */
  uv1?: Float32Array;
  /**
   * Triangle indices (u32).
   */
  indices: Uint32Array;
  /**
   * Optional stable mesh id used for visibility buffers.
   */
  meshId?: number;

  /**
    * 可选：meshlet 数据（预切分的三角簇）。
    * 如果提供，GPU 管线可走 meshlet 展开 + 剔除。
    */
  meshlets?: MeshletSource;
}

export interface SceneData {
  meshes: MeshData[];
  lights?: SceneLights;
}

export interface CameraUniforms {
  /**
   * Combined view-projection matrix (column-major, length 16).
   */
  viewProj: Float32Array;
  /**
   * 上一帧的 view-projection，用于速度计算。
   */
  prevViewProj: Float32Array;
  /**
   * Model transform applied to all vertices (column-major, length 16).
   * For simple scenes we apply a single model; per-mesh transforms can be added later.
   */
  model: Float32Array;
  /**
   * 相机世界空间位置 (xyz, w 未使用)。
   */
  cameraPos: Float32Array;
}

export interface DirectionalLightData {
  direction: Float32Array; // xyz
  color: Float32Array; // rgb
  intensity: number;
}

export interface PointLightData {
  position: Float32Array; // xyz
  color: Float32Array; // rgb
  intensity: number;
  range: number;
}

export interface SceneLights {
  directional?: DirectionalLightData[];
  point?: PointLightData[];
}

/**
 * meshlet 输入数据定义（CPU 预处理）。
 * triangles: 每个 meshlet 最多 64 个三角形，使用索引指向 mesh.indices。
 * bounds: 每个 meshlet 的 AABB，长度为 meshletCount * 6，顺序 [minX,minY,minZ,maxX,maxY,maxZ]。
 * lookup: 每个 mesh对应一个 {offset,count}（length = meshCount*2），用于实例 -> meshlet 展开。
 */
export interface MeshletSource {
  triangles: Uint32Array;
  bounds: Float32Array;
  lookup: Uint32Array;
  meshletCount: number;
  maxTrianglesPerMeshlet: number;
}
