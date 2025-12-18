import { DeviceContext } from "../core/device.js";
import { GBuffer, GBufferState } from "./gbuffer.js";
import { HzbBuilder } from "./hzb.js";
import { MeshletPipeline } from "./meshletPipeline.js";
import { uploadMeshlets, MeshletBuffers, mergeMeshletSources } from "./meshletResources.js";
import { CameraUniforms, MeshData, MeshletSource, SceneData } from "../scene/types.js";
import { buildTrivialMeshlets } from "../scene/meshlet.js";
import { PbrMaterial, uploadMaterials, createSolidTexture, MaterialGPU } from "./materials.js";
import { TextureTable } from "./textures.js";
import { uploadDirectionalLights, DirectionalLight } from "./lights.js";
import { ShadingPass } from "./shadingPass.js";

type BufferWithCount = { buffer: GPUBuffer; count: number };

interface MeshMeta {
  indexOffset: number; // 起始三角的索引位置（以 uint32 索引计数）
}

/**
 * Meshlet 驱动的渲染器：实例->meshlet->三角展开，使用 indirect draw。
 */
export class MeshletRenderer {
  private deviceCtx!: DeviceContext;
  private canvas!: HTMLCanvasElement;
  private context!: GPUCanvasContext;

  private gbuffer!: GBuffer;
  private hzbBuilder!: HzbBuilder;
  private hzbTexture: GPUTexture | null = null;

  private pipeline!: GPURenderPipeline;
  private meshletPipeline!: MeshletPipeline;
  private cameraBuffer!: GPUBuffer;
  private cameraBindGroup!: GPUBindGroup;
  private shadingBindGroup!: GPUBindGroup;

  private vertices!: BufferWithCount;
  private indices!: BufferWithCount;
  private meshMeta!: GPUBuffer;
  private meshlets!: MeshletBuffers;
  private instanceMeshes!: GPUBuffer;
  private instanceCount = 0;
  private normalBuffer?: GPUBuffer;
  private uvBuffer?: GPUBuffer;
  private tangentBuffer?: GPUBuffer;
  private uv1Buffer?: GPUBuffer;
  private triIdBuffer!: GPUBuffer;

  // scratch
  private meshletDefs!: GPUBuffer;
  private meshletDefCounter!: GPUBuffer;
  private meshletMask!: GPUBuffer;
  private triangleDefs!: GPUBuffer;
  private triangleCounter!: GPUBuffer;
  private drawIndirect!: GPUBuffer;

  // 材质与贴图
  private materials!: MaterialGPU;
  private textures: GPUTexture[] = [];
  private sampler!: GPUSampler;
  private shadingPass!: ShadingPass;
  private textureTable!: TextureTable;
  private dirLightsBuffer!: GPUBuffer;
  // 纹理表（分槽）
  private texBaseColor!: TextureTable;
  private texMR!: TextureTable;
  private texNormal!: TextureTable;
  private texEmissive!: TextureTable;
  private texAO!: TextureTable;

  async initialize(canvas: HTMLCanvasElement): Promise<void> {
    const context = canvas.getContext("webgpu");
    if (!context) throw new Error("Failed to acquire GPUCanvasContext");
    this.canvas = canvas;
    this.context = context;

    this.deviceCtx = await DeviceContext.create();
    this.context.configure({
      device: this.deviceCtx.device,
      format: this.deviceCtx.presentationFormat,
      alphaMode: "opaque",
    });

    this.gbuffer = new GBuffer(this.deviceCtx.device);
    this.hzbBuilder = new HzbBuilder(this.deviceCtx.device);
    this.meshletPipeline = new MeshletPipeline(this.deviceCtx.device);
    this.shadingPass = new ShadingPass(this.deviceCtx.device);
    this.createPipelines();
    this.createCameraResources();

    // 默认纹理/采样器
    this.sampler = this.deviceCtx.device.createSampler({
      magFilter: "linear",
      minFilter: "linear",
      mipmapFilter: "linear",
      addressModeU: "repeat",
      addressModeV: "repeat",
    });
    this.texBaseColor = new TextureTable(this.deviceCtx.device, 16);
    this.texMR = new TextureTable(this.deviceCtx.device, 16);
    this.texNormal = new TextureTable(this.deviceCtx.device, 16);
    this.texEmissive = new TextureTable(this.deviceCtx.device, 16);
    this.texAO = new TextureTable(this.deviceCtx.device, 16);
  }

  resize(width: number, height: number): void {
    this.canvas.width = width;
    this.canvas.height = height;
    this.gbuffer.ensureSize(width, height);
    this.hzbTexture = null;
  }

  uploadScene(scene: SceneData): void {
    // 1) 几何合并并记录每个 mesh 的 index 偏移
    const merged = mergeMeshesWithMeta(scene.meshes);
    this.vertices = uploadVertexBuffer(this.deviceCtx.device, merged.vertices);
    this.indices = uploadIndexBuffer(this.deviceCtx.device, merged.indices);
    if (merged.normals) {
      this.normalBuffer = uploadStorageFloat(this.deviceCtx.device, merged.normals, "normals");
    }
    if (merged.uvs) {
      this.uvBuffer = uploadStorageFloat(this.deviceCtx.device, merged.uvs, "uvs");
    }
    if (merged.tangents) {
      this.tangentBuffer = uploadStorageFloat(this.deviceCtx.device, merged.tangents, "tangents");
    }
    if (merged.uv1) {
      this.uv1Buffer = uploadStorageFloat(this.deviceCtx.device, merged.uv1, "uv1");
    }
    this.meshMeta = uploadMeshMeta(this.deviceCtx.device, merged.meta);

    // 2) meshlet 数据（缺省则构建简易版本）
    const meshletSources: MeshletSource[] = scene.meshes.map((m) =>
      m.meshlets ?? buildTrivialMeshlets(m),
    );
    const mergedMeshlets = mergeMeshletSources(meshletSources);
    this.meshlets = uploadMeshlets(this.deviceCtx.device, mergedMeshlets);

    // 3) 实例列表（简单：每个 mesh 一个实例）
    this.instanceCount = scene.meshes.length;
    const instanceMeshIdx = new Uint32Array(this.instanceCount);
    for (let i = 0; i < this.instanceCount; i++) instanceMeshIdx[i] = i;
    this.instanceMeshes = uploadStorageUint(
      this.deviceCtx.device,
      instanceMeshIdx,
      "instance-meshes",
    );

    // 4) 材质（目前：每个 mesh 一个材质）
    // 4) 默认纹理填充
    const white = createSolidTexture(this.deviceCtx.device, [1, 1, 1, 1]);
    const mrDefault = createSolidTexture(this.deviceCtx.device, [0, 1, 0, 1]); // rough=1, metal=0
    const normalDefault = createSolidTexture(this.deviceCtx.device, [0.5, 0.5, 1, 1]);
    const black = createSolidTexture(this.deviceCtx.device, [0, 0, 0, 1]);
    this.texBaseColor.addTexture(white);
    this.texMR.addTexture(mrDefault);
    this.texNormal.addTexture(normalDefault);
    this.texEmissive.addTexture(black);
    this.texAO.addTexture(white);

    const materials: PbrMaterial[] = scene.meshes.map((m, idx) => ({
      baseColorFactor: new Float32Array([1, 1, 1, 1]),
      emissiveFactor: new Float32Array([0, 0, 0]),
      metallicFactor: 0.0,
      roughnessFactor: 1.0,
      occlusionStrength: 1.0,
      baseColorTexture: 0,
      metallicRoughnessTexture: 0,
      normalTexture: 0,
      emissiveTexture: 0,
      occlusionTexture: 0,
    }));
    this.materials = uploadMaterials(this.deviceCtx.device, materials);

    // 5) 光源（简单：一个平行光）
    const light: DirectionalLight = {
      direction: new Float32Array([0.4, 1.0, 0.2]),
      color: new Float32Array([1.0, 1.0, 1.0]),
      intensity: 1.5,
    };
    this.dirLightsBuffer = uploadDirectionalLights(this.deviceCtx.device, [light]).buffer;

    // 6) scratch 缓冲
    const meshletCap = this.meshlets.meshletCount;
    const triCap = meshletCap * this.meshlets.maxTrianglesPerMeshlet;
    this.meshletDefs = this.deviceCtx.device.createBuffer({
      label: "scratch/meshletDefs",
      size: meshletCap * 8, // 2*u32
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.meshletDefCounter = this.deviceCtx.device.createBuffer({
      label: "scratch/meshletCounter",
      size: 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.meshletMask = this.deviceCtx.device.createBuffer({
      label: "scratch/meshletMask",
      size: meshletCap * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.triangleDefs = this.deviceCtx.device.createBuffer({
      label: "scratch/triangleDefs",
      size: triCap * 8, // 2*u32
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.triangleCounter = this.deviceCtx.device.createBuffer({
      label: "scratch/triangleCounter",
      size: 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.drawIndirect = this.deviceCtx.device.createBuffer({
      label: "scratch/drawIndirect",
      size: 16,
      usage: GPUBufferUsage.INDIRECT | GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    // triId buffer: 为每个三角写入三角 id
    this.triIdBuffer = this.deviceCtx.device.createBuffer({
      label: "scratch/triIds",
      size: this.indices.count / 3 * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      mappedAtCreation: true,
    });
    const triArr = new Uint32Array(this.triIdBuffer.getMappedRange());
    for (let i = 0; i < this.indices.count / 3; i++) triArr[i] = i;
    this.triIdBuffer.unmap();
  }

  render(camera: CameraUniforms): void {
    if (!this.meshlets) return;

    const width = this.canvas.width;
    const height = this.canvas.height;
    const gb = this.gbuffer.ensureSize(width, height);
    if (!this.hzbTexture) this.hzbTexture = this.hzbBuilder.createTarget(width, height);

    this.updateCamera(camera);

    const encoder = this.deviceCtx.device.createCommandEncoder({ label: "frame" });

    // 1) meshlet 管线：展开 + 剔除 + 三角展开
    this.meshletPipeline.run({
      encoder,
      meshlets: this.meshlets,
      instanceMeshesBuffer: this.instanceMeshes,
      instanceCount: this.instanceCount,
      cameraBuffer: this.cameraBuffer,
      hzbTexture: this.hzbTexture!, // 使用上一帧 HZB
      scratch: {
        meshletDefs: this.meshletDefs,
        meshletDefCounter: this.meshletDefCounter,
        meshletMask: this.meshletMask,
        triangleDefs: this.triangleDefs,
        triangleCounter: this.triangleCounter,
      },
    });

    // 2) 生成 indirect draw 参数（triangleCounter * 3 顶点）
    writeDrawIndirect(this.deviceCtx.device, encoder, this.drawIndirect, this.triangleCounter);

    // 3) GBuffer 生成，清屏
    this.drawGBufferPass(encoder, gb, true);

    // 4) 构建当前帧 HZB
    this.hzbBuilder.build(encoder, gb.depth, this.hzbTexture!, width, height);

    // 5) 使用更新后的 HZB 再跑一次（改善首帧剔除），不清屏直接追加
    this.meshletPipeline.run({
      encoder,
      meshlets: this.meshlets,
      instanceMeshesBuffer: this.instanceMeshes,
      instanceCount: this.instanceCount,
      cameraBuffer: this.cameraBuffer,
      hzbTexture: this.hzbTexture!, // 当前帧 HZB
      scratch: {
        meshletDefs: this.meshletDefs,
        meshletDefCounter: this.meshletDefCounter,
        meshletMask: this.meshletMask,
        triangleDefs: this.triangleDefs,
        triangleCounter: this.triangleCounter,
      },
    });
    writeDrawIndirect(this.deviceCtx.device, encoder, this.drawIndirect, this.triangleCounter);
    this.drawGBufferPass(encoder, gb, false);

    // 6) 光照合成到 hdrColor
    this.drawShadingPass(encoder, gb);

    this.deviceCtx.device.queue.submit([encoder.finish()]);
  }

  private createPipelines(): void {
    const device = this.deviceCtx.device;
    const shaderVert = /* wgsl */ `
struct Camera {
    model : mat4x4<f32>,
    viewProj : mat4x4<f32>,
    cameraPos : vec4<f32>,
    prevViewProj : mat4x4<f32>,
};
struct TriangleDef {
    meshIndex: u32,
    triIndex: u32,
};
struct MeshMeta {
    indexOffset: u32,
};

@group(0) @binding(0) var<uniform> camera : Camera;
@group(0) @binding(1) var<storage, read> triangleDefs : array<TriangleDef>;
@group(0) @binding(2) var<storage, read> meshMeta : array<MeshMeta>;
@group(0) @binding(3) var<storage, read> indices : array<u32>;
@group(0) @binding(4) var<storage, read> positions : array<vec3<f32>>;
@group(0) @binding(5) var<storage, read> normals : array<vec3<f32>>;
@group(0) @binding(6) var<storage, read> tangents : array<vec4<f32>>;
@group(0) @binding(7) var<storage, read> uvs : array<vec2<f32>>;
@group(0) @binding(8) var<storage, read> uv1s : array<vec2<f32>>;
@group(0) @binding(9) var<storage, read> materials : array<Material>;
@group(0) @binding(10) var baseColorTex : array<texture_2d<f32>, 16>;
@group(0) @binding(11) var metallicRoughnessTex : array<texture_2d<f32>, 16>;
@group(0) @binding(12) var normalTex : array<texture_2d<f32>, 16>;
@group(0) @binding(13) var emissiveTex : array<texture_2d<f32>, 16>;
@group(0) @binding(14) var occlusionTex : array<texture_2d<f32>, 16>;
@group(0) @binding(15) var samp : sampler;
@group(0) @binding(16) var<storage, read> triIds : array<u32>;

struct VSOut {
    @builtin(position) position : vec4<f32>,
    @location(0) clipCurr : vec4<f32>,
    @location(1) clipPrev : vec4<f32>,
    @location(2) @interpolate(flat) triId : u32,
    @location(3) worldPos : vec3<f32>,
    @location(4) normal : vec3<f32>,
    @location(5) @interpolate(flat) meshIndex : u32,
    @location(6) uv : vec2<f32>,
    @location(7) tangent : vec4<f32>,
};

@vertex
fn main(@builtin(vertex_index) vid : u32) -> VSOut {
    let triId = vid / 3u;
    let corner = vid % 3u;
    let tri = triangleDefs[triId];
    let meta = meshMeta[tri.meshIndex];
    let idx = indices[meta.indexOffset + tri.triIndex * 3u + corner];
    let pos = positions[idx];
    let nrm = normals[idx];
    let tng = tangents[idx];
    let uv = uvs[idx];

    var out : VSOut;
    let world = camera.model * vec4(pos, 1.0);
    let clipCurr = camera.viewProj * world;
    let clipPrev = camera.prevViewProj * world;
    out.position = clipCurr;
    out.clipCurr = clipCurr;
    out.clipPrev = clipPrev;
    out.triId = triIds[tri.triIndex];
    out.worldPos = world.xyz;
    out.normal = nrm;
    out.meshIndex = tri.meshIndex;
    out.uv = uv;
    out.tangent = tng;
    return out;
}
`;

    const shaderFrag = /* wgsl */ `
struct Material {
    baseColorFactor: vec4<f32>;
    emissiveFactor: vec4<f32>;
    mro: vec4<f32>; // metallic, roughness, occlusion, unused
    tex0: vec4<u32>;
    tex1: vec4<u32>;
};


struct FSOut {
    @location(0) gAlbedoAo : vec4<f32>,
    @location(1) gNormalRoughness : vec4<f32>,
    @location(2) gEmissiveMetal : vec4<f32>,
    @location(3) outMesh : u32,
    @location(4) outTri : u32,
    @location(5) velocity : vec2<f32>,
};

@fragment
fn main(
    @location(0) clipCurr : vec4<f32>,
    @location(1) clipPrev : vec4<f32>,
    @location(2) triId : u32,
    @location(3) worldPos : vec3<f32>,
    @location(4) normal : vec3<f32>,
    @location(5) meshIndex : u32,
    @location(6) uv : vec2<f32>,
    @location(7) tangent : vec4<f32>
) -> FSOut {
    let mat = materials[meshIndex];
    let bcIdx = mat.tex0.x;
    let albedoSample = textureSample(baseColorTex[bcIdx], samp, uv);
    let albedo = mat.baseColorFactor.rgb * albedoSample.rgb;
    let ao = mat.mro.z;
    var roughness = mat.mro.y;
    var metallic = mat.mro.x;
    var emissive = mat.emissiveFactor.rgb;
    // MR 贴图：假设 R=Occlusion (或未用), G=Roughness, B=Metallic
    let mrIdx = mat.tex0.y;
    let mrSample = textureSample(metallicRoughnessTex[mrIdx], samp, uv).rgb;
    roughness = clamp(mrSample.g * roughness, 0.04, 1.0);
    metallic = clamp(mrSample.b * metallic, 0.0, 1.0);
    // Occlusion
    let occIdx = mat.tex1.x;
    let occSample = textureSample(occlusionTex[occIdx], samp, uv).r;
    let aoCombined = ao * occSample;
    // 法线贴图
    let nIdx = mat.tex0.z;
    let nSample = textureSample(normalTex[nIdx], samp, uv).xyz * 2.0 - 1.0;
    let T = normalize(tangent.xyz);
    let B = normalize(cross(normal, T) * tangent.w);
    let N = normalize(normal);
    let tbn = mat3x3<f32>(T, B, N);
    let worldNormal = normalize(tbn * nSample);
    // Emissive
    let eIdx = mat.tex0.w;
    let eSample = textureSample(emissiveTex[eIdx], samp, uv).rgb;
    emissive = emissive + eSample;

    var out : FSOut;
    // 速度（屏幕空间）
    let currNdc = clipCurr.xy / clipCurr.w;
    let prevNdc = clipPrev.xy / clipPrev.w;
    let vel = (currNdc - prevNdc) * 0.5; // [-1,1] -> [-0.5,0.5]

    out.gAlbedoAo = vec4(albedo, aoCombined);
    out.gNormalRoughness = vec4(normalize(worldNormal), roughness);
    out.gEmissiveMetal = vec4(emissive, metallic);
    out.outMesh = meshIndex;
    out.outTri = triId;
    out.velocity = vel;
    return out;
}
`;

    this.pipeline = device.createRenderPipeline({
      label: "meshlet-gbuffer",
      layout: "auto",
      vertex: {
        module: device.createShaderModule({ code: shaderVert }),
      },
      fragment: {
        module: device.createShaderModule({ code: shaderFrag }),
        targets: [
          { format: "rgba16float" }, // Albedo+AO
          { format: "rgba16float" }, // Normal+Roughness
          { format: "rgba16float" }, // Emissive+Metallic
          { format: "r32uint" },     // Mesh ID
          { format: "r32uint" },     // Tri ID
          { format: "rg16float" },   // Velocity
        ],
      },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "less" },
    });
  }

  private createCameraResources(): void {
    const device = this.deviceCtx.device;
    this.cameraBuffer = device.createBuffer({
      label: "camera",
      size: 52 * 4, // model(16)+viewProj(16)+cameraPos(4)+prevViewProj(16)
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    // 占位绑定将在 drawGBufferPass 中重建
    this.cameraBindGroup = device.createBindGroup({
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.cameraBuffer } },
        { binding: 1, resource: { buffer: device.createBuffer({ label: "tmp", size: 8, usage: GPUBufferUsage.STORAGE }) } },
        { binding: 2, resource: { buffer: device.createBuffer({ label: "tmp", size: 4, usage: GPUBufferUsage.STORAGE }) } },
        { binding: 3, resource: { buffer: device.createBuffer({ label: "tmp", size: 4, usage: GPUBufferUsage.STORAGE }) } },
        { binding: 4, resource: { buffer: device.createBuffer({ label: "tmp", size: 12, usage: GPUBufferUsage.STORAGE }) } },
        { binding: 5, resource: { buffer: device.createBuffer({ label: "tmp", size: 12, usage: GPUBufferUsage.STORAGE }) } },
        { binding: 6, resource: { buffer: device.createBuffer({ label: "tmp", size: 16, usage: GPUBufferUsage.STORAGE }) } },
        { binding: 7, resource: { buffer: device.createBuffer({ label: "tmp", size: 8, usage: GPUBufferUsage.STORAGE }) } },
        { binding: 8, resource: { buffer: device.createBuffer({ label: "tmp", size: 8, usage: GPUBufferUsage.STORAGE }) } },
        { binding: 9, resource: { buffer: device.createBuffer({ label: "tmp", size: 64, usage: GPUBufferUsage.STORAGE }) } },
        { binding: 10, resource: [createSolidTexture(device, [1,1,1,1]).createView()] },
        { binding: 11, resource: [createSolidTexture(device, [1,1,1,1]).createView()] },
        { binding: 12, resource: [createSolidTexture(device, [1,1,1,1]).createView()] },
        { binding: 13, resource: [createSolidTexture(device, [1,1,1,1]).createView()] },
        { binding: 14, resource: [createSolidTexture(device, [1,1,1,1]).createView()] },
        { binding: 15, resource: this.sampler },
        { binding: 16, resource: { buffer: device.createBuffer({ label: "tmp", size: 4, usage: GPUBufferUsage.STORAGE }) } },
      ],
    });
  }

  private updateCamera(camera: CameraUniforms): void {
    const data = new Float32Array(52);
    data.set(camera.model, 0);
    data.set(camera.viewProj, 16);
    data.set(camera.cameraPos, 32);
    data.set(camera.prevViewProj, 36);
    this.deviceCtx.device.queue.writeBuffer(this.cameraBuffer, 0, data.buffer);
  }

  private drawGBufferPass(encoder: GPUCommandEncoder, gb: GBufferState, clear: boolean): void {
    // 更新绑定（triangleDefs/meshMeta/indices/positions）
    const bcViews = this.texBaseColor.getViews();
    const mrViews = this.texMR.getViews();
    const nrmViews = this.texNormal.getViews();
    const emiViews = this.texEmissive.getViews();
    const aoViews = this.texAO.getViews();
    this.cameraBindGroup = this.deviceCtx.device.createBindGroup({
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.cameraBuffer } },
        { binding: 1, resource: { buffer: this.triangleDefs } },
        { binding: 2, resource: { buffer: this.meshMeta } },
        { binding: 3, resource: { buffer: this.indices.buffer } },
        { binding: 4, resource: { buffer: this.vertices.buffer } },
        { binding: 5, resource: { buffer: this.normalBuffer ?? this.vertices.buffer } },
        { binding: 6, resource: { buffer: this.tangentBuffer ?? this.vertices.buffer } },
        { binding: 7, resource: { buffer: this.uvBuffer ?? this.vertices.buffer } },
        { binding: 8, resource: { buffer: this.uv1Buffer ?? this.vertices.buffer } },
        { binding: 9, resource: { buffer: this.materials.buffer } },
        { binding: 10, resource: bcViews },
        { binding: 11, resource: mrViews },
        { binding: 12, resource: nrmViews },
        { binding: 13, resource: emiViews },
        { binding: 14, resource: aoViews },
        { binding: 15, resource: this.sampler },
        { binding: 16, resource: { buffer: this.triIdBuffer } },
      ],
    });

    const albedoView = gb.gAlbedoAo.createView();
    const normalView = gb.gNormalRoughness.createView();
    const emissiveView = gb.gEmissiveMetal.createView();
    const meshView = gb.visibilityMesh.createView();
    const triView = gb.visibilityTri.createView();
    const velView = gb.velocity.createView();
    const depthView = gb.depth.createView();

    const pass = encoder.beginRenderPass({
      label: "meshlet-visibility-pass",
      colorAttachments: [
        {
          view: albedoView,
          clearValue: { r: 0.1, g: 0.1, b: 0.12, a: 1 },
          loadOp: clear ? "clear" : "load",
          storeOp: "store",
        },
        {
          view: normalView,
          clearValue: { r: 0, g: 0, b: 0, a: 0 },
          loadOp: clear ? "clear" : "load",
          storeOp: "store",
        },
        { view: emissiveView, clearValue: { r: 0, g: 0, b: 0, a: 0 }, loadOp: clear ? "clear" : "load", storeOp: "store" },
        { view: meshView, clearValue: { r: 0, g: 0, b: 0, a: 0 }, loadOp: clear ? "clear" : "load", storeOp: "store" },
        { view: triView, clearValue: { r: 0, g: 0, b: 0, a: 0 }, loadOp: clear ? "clear" : "load", storeOp: "store" },
        { view: velView, clearValue: { r: 0, g: 0, b: 0, a: 0 }, loadOp: clear ? "clear" : "load", storeOp: "store" },
      ],
      depthStencilAttachment: {
        view: depthView,
        depthLoadOp: clear ? "clear" : "load",
        depthStoreOp: "store",
        depthClearValue: 1.0,
      },
    });

    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.cameraBindGroup);
    pass.drawIndirect(this.drawIndirect, 0);
    pass.end();
  }

  private drawShadingPass(encoder: GPUCommandEncoder, gb: GBufferState) {
    const hdrView = gb.hdrColor.createView();
    this.shadingPass.draw(
      encoder,
      hdrView,
      gb.gAlbedoAo.createView(),
      gb.gNormalRoughness.createView(),
      gb.gEmissiveMetal.createView(),
      gb.depth.createView(),
      gb.velocity.createView(),
      this.sampler,
      this.cameraBuffer,
      this.dirLightsBuffer,
    );

    // blit 到 swapchain（简单复制）
    const swapView = this.context.getCurrentTexture().createView();
    const pass = encoder.beginRenderPass({
      label: "blit",
      colorAttachments: [
        {
          view: swapView,
          loadOp: "clear",
          storeOp: "store",
          clearValue: { r: 0, g: 0, b: 0, a: 1 },
        },
      ],
    });
    // full-screen draw from hdrColor
    const module = this.deviceCtx.device.createShaderModule({
      code: /* wgsl */ `
@group(0) @binding(0) var srcTex : texture_2d<f32>;
@group(0) @binding(1) var samp : sampler;
struct VSOut { @builtin(position) pos : vec4<f32>, @location(0) uv : vec2<f32>; };
@vertex fn vs_main(@builtin(vertex_index) vid:u32)->VSOut{
  var pos = array<vec2<f32>,3>(vec2(-1.0,-1.0), vec2(3.0,-1.0), vec2(-1.0,3.0));
  var o:VSOut; o.pos=vec4(pos[vid],0,1); o.uv=pos[vid]*0.5+vec2(0.5); return o;
}
@fragment fn fs_main(@location(0) uv:vec2<f32>)->@location(0) vec4<f32>{
  return vec4(textureSample(srcTex, samp, uv).rgb,1.0);
}
`,
    });
    const pipeline = this.deviceCtx.device.createRenderPipeline({
      layout: "auto",
      vertex: { module, entryPoint: "vs_main" },
      fragment: { module, entryPoint: "fs_main", targets: [{ format: this.deviceCtx.presentationFormat }] },
      primitive: { topology: "triangle-list" },
    });
    const bind = this.deviceCtx.device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: hdrView },
        { binding: 1, resource: this.sampler },
      ],
    });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bind);
    pass.draw(3);
    pass.end();
  }
}

function mergeMeshesWithMeta(meshes: MeshData[]): {
  vertices: Float32Array;
  indices: Uint32Array;
  meta: MeshMeta[];
  normals?: Float32Array;
  uvs?: Float32Array;
  tangents?: Float32Array;
  uv1?: Float32Array;
} {
  let vertexCount = 0;
  let indexCount = 0;
  for (const m of meshes) {
    vertexCount += m.vertices.length / 3;
    indexCount += m.indices.length;
  }
  const vertices = new Float32Array(vertexCount * 3);
  const indices = new Uint32Array(indexCount);
  const normals = meshes.some((m) => m.normals) ? new Float32Array(vertexCount * 3) : undefined;
  const uvs = meshes.some((m) => m.uvs) ? new Float32Array(vertexCount * 2) : undefined;
  const tangents = meshes.some((m) => m.tangents) ? new Float32Array(vertexCount * 4) : undefined;
  const uv1 = meshes.some((m) => m.uv1) ? new Float32Array(vertexCount * 2) : undefined;
  const meta: MeshMeta[] = [];

  let vCursor = 0;
  let iCursor = 0;
  let currentVertexOffset = 0;
  for (const m of meshes) {
    const vCount = m.vertices.length / 3;
    vertices.set(m.vertices, vCursor * 3);
    if (normals && m.normals) normals.set(m.normals, vCursor * 3);
    if (uvs && m.uvs) uvs.set(m.uvs, vCursor * 2);
    if (tangents && m.tangents) tangents.set(m.tangents, vCursor * 4);
    if (uv1 && m.uv1) uv1.set(m.uv1, vCursor * 2);
    const indexOffset = iCursor;
    for (let i = 0; i < m.indices.length; i++) {
      indices[iCursor++] = m.indices[i] + currentVertexOffset;
    }
    meta.push({ indexOffset });
    vCursor += vCount;
    currentVertexOffset += vCount;
  }
  return { vertices, indices, meta, normals, uvs, tangents, uv1 };
}

function uploadVertexBuffer(device: GPUDevice, data: Float32Array): BufferWithCount {
  const buf = device.createBuffer({
    label: "meshlet/vertices",
    size: data.byteLength,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    mappedAtCreation: true,
  });
  new Float32Array(buf.getMappedRange()).set(data);
  buf.unmap();
  return { buffer: buf, count: data.length / 3 };
}

function uploadIndexBuffer(device: GPUDevice, data: Uint32Array): BufferWithCount {
  const buf = device.createBuffer({
    label: "meshlet/indices",
    size: data.byteLength,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    mappedAtCreation: true,
  });
  new Uint32Array(buf.getMappedRange()).set(data);
  buf.unmap();
  return { buffer: buf, count: data.length };
}

function uploadMeshMeta(device: GPUDevice, meta: MeshMeta[]): GPUBuffer {
  const arr = new Uint32Array(meta.length);
  meta.forEach((m, i) => (arr[i] = m.indexOffset));
  return uploadStorageUint(device, arr, "meshlet/meta");
}

function uploadStorageFloat(device: GPUDevice, data: Float32Array, label: string): GPUBuffer {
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

function uploadStorageUint(device: GPUDevice, data: Uint32Array, label: string): GPUBuffer {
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

function writeDrawIndirect(
  device: GPUDevice,
  encoder: GPUCommandEncoder,
  indirect: GPUBuffer,
  counter: GPUBuffer,
) {
  // 利用小 compute 将 counter*3 写入 indirect buffer
  const module = device.createShaderModule({
    code: /* wgsl */ `
@group(0) @binding(0) var<storage, read> counterBuf : array<u32>;
@group(0) @binding(1) var<storage, read_write> outBuf : array<u32>;
@compute @workgroup_size(1)
fn main(){
    let triCount = counterBuf[0];
    outBuf[0] = triCount * 3u; // vertexCount
    outBuf[1] = 1u;            // instanceCount
    outBuf[2] = 0u;            // firstVertex
    outBuf[3] = 0u;            // firstInstance
}
`,
  });
  const pipeline = device.createComputePipeline({
    layout: "auto",
    compute: { module },
  });
  const bindGroup = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: counter } },
      { binding: 1, resource: { buffer: indirect } },
    ],
  });
  const pass = encoder.beginComputePass({ label: "write-indirect" });
  pass.setPipeline(pipeline);
  pass.setBindGroup(0, bindGroup);
  pass.dispatchWorkgroups(1);
  pass.end();
}
