import type { SceneData } from "./types.js";
import type { MaterialGPU, PbrMaterial } from "../render/materials.js";
import { createSolidTexture, uploadMaterials } from "../render/materials.js";
import type { MeshletBuffers } from "../render/meshletResources.js";
import { mergeMeshletSources, uploadMeshlets } from "../render/meshletResources.js";
import { buildTrivialMeshlets } from "./meshlet.js";
import { TextureTable } from "../render/textures.js";
import type { DirectionalLight, PointLight } from "../render/lights.js";
import { uploadDirectionalLights, uploadPointLights } from "../render/lights.js";

type BufferWithCount = { buffer: GPUBuffer; count: number };

interface MeshMeta {
  indexOffset: number;
}

export class GPUScene {
  public vertices!: BufferWithCount;
  public indices!: BufferWithCount;
  public meshMeta!: GPUBuffer;
  public normals!: GPUBuffer;
  public tangents!: GPUBuffer;
  public uvs!: GPUBuffer;
  public uv1!: GPUBuffer;

  public meshlets!: MeshletBuffers;
  public instanceMeshes!: GPUBuffer;
  public instanceCount = 0;

  public materials!: MaterialGPU;
  public dirLights!: GPUBuffer;
  public primaryDirectionalLight: DirectionalLight | null = null;
  public pointLights!: GPUBuffer;
  public pointLightCount = 0;

  public texBaseColor: TextureTable;
  public texMR: TextureTable;
  public texNormal: TextureTable;
  public texEmissive: TextureTable;
  public texAO: TextureTable;

  private readonly mrDefaultIdx: number;
  private readonly normalDefaultIdx: number;
  private readonly emissiveDefaultIdx: number;

  constructor(private readonly device: GPUDevice, textureTableCapacity = 16) {
    this.texBaseColor = new TextureTable(device, textureTableCapacity);
    this.texMR = new TextureTable(device, textureTableCapacity);
    this.texNormal = new TextureTable(device, textureTableCapacity);
    this.texEmissive = new TextureTable(device, textureTableCapacity);
    this.texAO = new TextureTable(device, textureTableCapacity);

    // 默认贴图（TextureTable 构造时 index=0 是白色）
    this.mrDefaultIdx = this.texMR.addTexture(createSolidTexture(device, [0, 1, 0, 1])); // rough=1, metal=0
    this.normalDefaultIdx = this.texNormal.addTexture(createSolidTexture(device, [0.5, 0.5, 1, 1]));
    this.emissiveDefaultIdx = this.texEmissive.addTexture(createSolidTexture(device, [0, 0, 0, 1]));
  }

  upload(scene: SceneData) {
    // 1) 合并几何并记录 mesh 索引偏移
    const merged = mergeMeshesWithMeta(scene);
    this.vertices = uploadStorageVec3(this.device, merged.vertices, "scene/positions");
    this.indices = uploadStorageU32(this.device, merged.indices, "scene/indices");
    this.meshMeta = uploadMeshMeta(this.device, merged.meta);

    this.normals = uploadStorageF32(this.device, merged.normals, "scene/normals");
    this.tangents = uploadStorageF32(this.device, merged.tangents, "scene/tangents");
    this.uvs = uploadStorageF32(this.device, merged.uvs, "scene/uv0");
    this.uv1 = uploadStorageF32(this.device, merged.uv1, "scene/uv1");

    // 2) meshlet 合并上传（每 mesh 若未提供则用 trivial 构建）
    const meshletSources = scene.meshes.map((m) => m.meshlets ?? buildTrivialMeshlets(m));
    const mergedMeshlets = mergeMeshletSources(meshletSources);
    this.meshlets = uploadMeshlets(this.device, mergedMeshlets);

    // 3) 实例列表（简单：每 mesh 一个实例，instanceMeshes 存 meshIndex）
    this.instanceCount = scene.meshes.length;
    const instanceMeshIdx = new Uint32Array(this.instanceCount);
    for (let i = 0; i < this.instanceCount; i++) instanceMeshIdx[i] = i;
    this.instanceMeshes = uploadStorageU32Only(this.device, instanceMeshIdx, "scene/instanceMeshes");

    // 4) 默认材质（每 mesh 一个材质，后续可对齐为 materialId + bindless 贴图表）
    const materials: PbrMaterial[] = scene.meshes.map(() => ({
      baseColorFactor: new Float32Array([1, 1, 1, 1]),
      emissiveFactor: new Float32Array([0, 0, 0]),
      metallicFactor: 0.0,
      roughnessFactor: 1.0,
      occlusionStrength: 1.0,
      baseColorTexture: 0,
      metallicRoughnessTexture: this.mrDefaultIdx,
      normalTexture: this.normalDefaultIdx,
      emissiveTexture: this.emissiveDefaultIdx,
      occlusionTexture: 0,
    }));
    this.materials = uploadMaterials(this.device, materials);

    // 5) 光源
    const directionalLights: DirectionalLight[] =
      scene.lights?.directional?.map((l) => ({
        direction: l.direction,
        color: l.color,
        intensity: l.intensity,
      })) ?? [
        {
          direction: new Float32Array([0.4, 1.0, 0.2]),
          color: new Float32Array([1.0, 1.0, 1.0]),
          intensity: 1.5,
        },
      ];
    this.dirLights = uploadDirectionalLights(this.device, directionalLights).buffer;
    this.primaryDirectionalLight = directionalLights[0] ?? null;

    const pointLights: PointLight[] =
      scene.lights?.point?.map((l) => ({
        position: l.position,
        color: l.color,
        intensity: l.intensity,
        range: l.range,
      })) ?? [
        {
          position: new Float32Array([2.0, 2.0, 2.0]),
          color: new Float32Array([1.0, 0.95, 0.9]),
          intensity: 30.0,
          range: 10.0,
        },
      ];
    const pointGpu = uploadPointLights(this.device, pointLights);
    this.pointLights = pointGpu.buffer;
    this.pointLightCount = pointGpu.count;
  }
}

function mergeMeshesWithMeta(scene: SceneData): {
  vertices: Float32Array;
  indices: Uint32Array;
  meta: MeshMeta[];
  normals: Float32Array;
  tangents: Float32Array;
  uvs: Float32Array;
  uv1: Float32Array;
} {
  const meshes = scene.meshes;
  let vertexCount = 0;
  let indexCount = 0;
  for (const m of meshes) {
    vertexCount += m.vertices.length / 3;
    indexCount += m.indices.length;
  }

  const vertices = new Float32Array(vertexCount * 3);
  const indices = new Uint32Array(indexCount);
  const normals = new Float32Array(vertexCount * 3);
  const tangents = new Float32Array(vertexCount * 4);
  const uvs = new Float32Array(vertexCount * 2);
  const uv1 = new Float32Array(vertexCount * 2);

  const meta: MeshMeta[] = [];
  let vCursor = 0;
  let iCursor = 0;
  let currentVertexOffset = 0;
  for (const m of meshes) {
    const vCount = m.vertices.length / 3;
    vertices.set(m.vertices, vCursor * 3);

    if (m.normals) {
      normals.set(m.normals, vCursor * 3);
    } else {
      for (let i = 0; i < vCount; i++) normals[(vCursor + i) * 3 + 2] = 1;
    }

    if (m.tangents) {
      tangents.set(m.tangents, vCursor * 4);
    } else {
      for (let i = 0; i < vCount; i++) {
        tangents[(vCursor + i) * 4 + 0] = 1;
        tangents[(vCursor + i) * 4 + 3] = 1;
      }
    }

    if (m.uvs) uvs.set(m.uvs, vCursor * 2);
    if (m.uv1) uv1.set(m.uv1, vCursor * 2);

    const indexOffset = iCursor;
    for (let i = 0; i < m.indices.length; i++) {
      indices[iCursor++] = m.indices[i] + currentVertexOffset;
    }
    meta.push({ indexOffset });
    vCursor += vCount;
    currentVertexOffset += vCount;
  }

  return { vertices, indices, meta, normals, tangents, uvs, uv1 };
}

function uploadStorageVec3(device: GPUDevice, data: Float32Array, label: string): BufferWithCount {
  const buf = device.createBuffer({
    label,
    size: data.byteLength,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    mappedAtCreation: true,
  });
  new Float32Array(buf.getMappedRange()).set(data);
  buf.unmap();
  return { buffer: buf, count: data.length / 3 };
}

function uploadStorageU32(device: GPUDevice, data: Uint32Array, label: string): BufferWithCount {
  const buf = device.createBuffer({
    label,
    size: data.byteLength,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    mappedAtCreation: true,
  });
  new Uint32Array(buf.getMappedRange()).set(data);
  buf.unmap();
  return { buffer: buf, count: data.length };
}

function uploadStorageU32Only(device: GPUDevice, data: Uint32Array, label: string): GPUBuffer {
  const buf = device.createBuffer({
    label,
    size: data.byteLength,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    mappedAtCreation: true,
  });
  new Uint32Array(buf.getMappedRange()).set(data);
  buf.unmap();
  return buf;
}

function uploadStorageF32(device: GPUDevice, data: Float32Array, label: string): GPUBuffer {
  const buf = device.createBuffer({
    label,
    size: data.byteLength,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    mappedAtCreation: true,
  });
  new Float32Array(buf.getMappedRange()).set(data);
  buf.unmap();
  return buf;
}

function uploadMeshMeta(device: GPUDevice, meta: MeshMeta[]): GPUBuffer {
  const arr = new Uint32Array(meta.length);
  meta.forEach((m, i) => (arr[i] = m.indexOffset));
  const buf = device.createBuffer({
    label: "scene/meshMeta",
    size: arr.byteLength,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    mappedAtCreation: true,
  });
  new Uint32Array(buf.getMappedRange()).set(arr);
  buf.unmap();
  return buf;
}
