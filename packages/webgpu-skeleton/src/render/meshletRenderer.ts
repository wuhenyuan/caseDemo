import { DeviceContext } from "../core/device.js";
import { GBuffer, GBufferState } from "./gbuffer.js";
import { HzbBuilder } from "./hzb.js";
import { MeshletPipeline } from "./meshletPipeline.js";
import {
  invertMat4,
  lookAtLH,
  multiplyMat4,
  orthoLH,
  transformPointMat4,
} from "../math/mat4.js";
import { CameraUniforms, SceneData } from "../scene/types.js";
import { GPUScene } from "../scene/gpuScene.js";
import {
  ClusterAssignPass,
  CLUSTER_X,
  CLUSTER_Y,
  CLUSTER_Z,
  MAX_LIGHTS_PER_CLUSTER,
} from "./passes/clusterAssign.js";
import { ShadingPass } from "./shadingPass.js";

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

  private scene!: GPUScene;
  private sceneUploaded = false;

  private pipeline!: GPURenderPipeline;
  private meshletPipeline!: MeshletPipeline;
  private clusterAssign!: ClusterAssignPass;
  private cameraBuffer!: GPUBuffer;
  private cameraBindGroup!: GPUBindGroup;
  private readonly invViewProj = new Float32Array(16);
  private clusterParamsBuffer!: GPUBuffer;
  private clusterLookupBuffer!: GPUBuffer;
  private clusterDataBuffer!: GPUBuffer;

  private shadowPipeline!: GPURenderPipeline;
  private shadowVpBuffer!: GPUBuffer;
  private shadowDepthTexture!: GPUTexture;
  private shadowSampler!: GPUSampler;
  private readonly shadowView = new Float32Array(16);
  private readonly shadowProj = new Float32Array(16);
  private readonly shadowVP = new Float32Array(16);
  private readonly tmp3 = new Float32Array(3);
  private shadowSize = 2048;

  // scratch
  private meshletDefs!: GPUBuffer;
  private meshletDefCounter!: GPUBuffer;
  private meshletMask!: GPUBuffer;
  private triangleDefs!: GPUBuffer;
  private triangleCounter!: GPUBuffer;
  private drawIndirect!: GPUBuffer;

  private sampler!: GPUSampler;
  private shadingPass!: ShadingPass;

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
    this.clusterAssign = new ClusterAssignPass(this.deviceCtx.device);
    this.shadingPass = new ShadingPass(this.deviceCtx.device);

    // 默认采样器（需先于 bind group 占位创建）
    this.sampler = this.deviceCtx.device.createSampler({
      magFilter: "linear",
      minFilter: "linear",
      mipmapFilter: "linear",
      addressModeU: "repeat",
      addressModeV: "repeat",
    });

    this.scene = new GPUScene(this.deviceCtx.device, 16);

    // clustered lighting buffers（固定容量，后续可对齐参考做动态 sizing）
    this.clusterParamsBuffer = this.deviceCtx.device.createBuffer({
      label: "cluster/params",
      size: 16,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.clusterLookupBuffer = this.deviceCtx.device.createBuffer({
      label: "cluster/lookup",
      size: CLUSTER_X * CLUSTER_Y * CLUSTER_Z * 8,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.clusterDataBuffer = this.deviceCtx.device.createBuffer({
      label: "cluster/data",
      size: (1 + CLUSTER_X * CLUSTER_Y * CLUSTER_Z * MAX_LIGHTS_PER_CLUSTER) * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });

    // shadow map（单方向光）
    this.shadowVpBuffer = this.deviceCtx.device.createBuffer({
      label: "shadow/lightVP",
      size: 16 * 4,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.shadowDepthTexture = this.deviceCtx.device.createTexture({
      label: "shadow/depth",
      size: [this.shadowSize, this.shadowSize],
      format: "depth32float",
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.shadowSampler = this.deviceCtx.device.createSampler({
      compare: "less",
      magFilter: "linear",
      minFilter: "linear",
    });

    this.createPipelines();
    this.createCameraResources();
  }

  resize(width: number, height: number): void {
    this.canvas.width = width;
    this.canvas.height = height;
    this.gbuffer.ensureSize(width, height);
    this.hzbTexture = null;
  }

  uploadScene(scene: SceneData): void {
    this.scene.upload(scene);
    this.sceneUploaded = true;

    // scratch 缓冲
    const meshletCap = this.scene.meshlets.meshletCount;
    const triCap = meshletCap * this.scene.meshlets.maxTrianglesPerMeshlet;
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
  }

  render(camera: CameraUniforms): void {
    if (!this.sceneUploaded) return;

    const width = this.canvas.width;
    const height = this.canvas.height;
    const gb = this.gbuffer.ensureSize(width, height);
    if (!this.hzbTexture) this.hzbTexture = this.hzbBuilder.createTarget(width, height);

    this.updateCamera(camera);
    // clear cluster allocator
    this.deviceCtx.device.queue.writeBuffer(this.clusterDataBuffer, 0, new Uint32Array([0]));

    const encoder = this.deviceCtx.device.createCommandEncoder({ label: "frame" });

    // clustered light assignment（本帧光照使用）
    this.clusterAssign.dispatch(
      encoder,
      this.cameraBuffer,
      this.clusterParamsBuffer,
      this.scene.pointLights,
      this.clusterLookupBuffer,
      this.clusterDataBuffer,
    );

    // 1) meshlet 管线：展开 + 剔除 + 三角展开
    this.meshletPipeline.run({
      encoder,
      meshlets: this.scene.meshlets,
      instanceMeshesBuffer: this.scene.instanceMeshes,
      instanceCount: this.scene.instanceCount,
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
      meshlets: this.scene.meshlets,
      instanceMeshesBuffer: this.scene.instanceMeshes,
      instanceCount: this.scene.instanceCount,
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

    // 5.5) shadow map（使用最终 triangleDefs/drawIndirect）
    this.drawShadowPass(encoder);

    // 6) 光照合成到 hdrColor
    this.drawShadingPass(encoder, gb);

    this.deviceCtx.device.queue.submit([encoder.finish()]);
  }

  private createPipelines(): void {
    const device = this.deviceCtx.device;
    const shader = /* wgsl */ `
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

struct Material {
    baseColorFactor: vec4<f32>,
    emissiveFactor: vec4<f32>,
    mro: vec4<f32>, // metallic, roughness, occlusion, unused
    tex0: vec4<u32>,
    tex1: vec4<u32>,
};

@group(0) @binding(0) var<uniform> camera : Camera;
@group(0) @binding(1) var<storage, read> triangleDefs : array<TriangleDef>;
@group(0) @binding(2) var<storage, read> meshMeta : array<MeshMeta>;
@group(0) @binding(3) var<storage, read> indices : array<u32>;

// 紧密排列的属性流（按 f32 存，和参考库 geometry_attribute_data 思路一致）
@group(0) @binding(4) var<storage, read> positions : array<f32>; // xyz
@group(0) @binding(5) var<storage, read> normals : array<f32>; // xyz
@group(0) @binding(6) var<storage, read> tangents : array<f32>; // xyzw
@group(0) @binding(7) var<storage, read> uvs : array<f32>; // uv
@group(0) @binding(8) var<storage, read> uv1s : array<f32>; // uv1（暂未用）

@group(0) @binding(9) var<storage, read> materials : array<Material>;
@group(0) @binding(10) var baseColorTex : array<texture_2d<f32>, 16>;
@group(0) @binding(11) var metallicRoughnessTex : array<texture_2d<f32>, 16>;
@group(0) @binding(12) var normalTex : array<texture_2d<f32>, 16>;
@group(0) @binding(13) var emissiveTex : array<texture_2d<f32>, 16>;
@group(0) @binding(14) var occlusionTex : array<texture_2d<f32>, 16>;
@group(0) @binding(15) var samp : sampler;

fn read_position(vertex_id: u32) -> vec3<f32> {
    let base = vertex_id * 3u;
    return vec3<f32>(
        positions[base + 0u],
        positions[base + 1u],
        positions[base + 2u],
    );
}

fn read_normal(vertex_id: u32) -> vec3<f32> {
    let base = vertex_id * 3u;
    return vec3<f32>(
        normals[base + 0u],
        normals[base + 1u],
        normals[base + 2u],
    );
}

fn read_tangent(vertex_id: u32) -> vec4<f32> {
    let base = vertex_id * 4u;
    return vec4<f32>(
        tangents[base + 0u],
        tangents[base + 1u],
        tangents[base + 2u],
        tangents[base + 3u],
    );
}

fn read_uv(vertex_id: u32) -> vec2<f32> {
    let base = vertex_id * 2u;
    return vec2<f32>(uvs[base + 0u], uvs[base + 1u]);
}

fn srgb_to_linear(c: vec3<f32>) -> vec3<f32> {
    return pow(c, vec3<f32>(2.2));
}

struct VSOut {
    @builtin(position) position : vec4<f32>,
    @location(0) clipCurr : vec4<f32>,
    @location(1) clipPrev : vec4<f32>,
    @location(2) @interpolate(flat) triId : u32,
    @location(3) normal : vec3<f32>,
    @location(4) @interpolate(flat) meshIndex : u32,
    @location(5) uv : vec2<f32>,
    @location(6) tangent : vec4<f32>,
};

@vertex
fn vs_main(@builtin(vertex_index) vid : u32) -> VSOut {
    let triListIndex = vid / 3u;
    let corner = vid % 3u;
    let tri = triangleDefs[triListIndex];
    let meta = meshMeta[tri.meshIndex];
    let idx = indices[meta.indexOffset + tri.triIndex * 3u + corner];

    let pos = read_position(idx);
    let nrm = read_normal(idx);
    let tng = read_tangent(idx);
    let uv = read_uv(idx);

    var out : VSOut;
    let world = camera.model * vec4<f32>(pos, 1.0);
    let clipCurr = camera.viewProj * world;
    let clipPrev = camera.prevViewProj * world;
    out.position = clipCurr;
    out.clipCurr = clipCurr;
    out.clipPrev = clipPrev;
    out.triId = tri.triIndex;
    out.normal = nrm;
    out.meshIndex = tri.meshIndex;
    out.uv = uv;
    out.tangent = tng;
    return out;
}

struct FSOut {
    @location(0) gAlbedoAo : vec4<f32>,
    @location(1) gNormalRoughness : vec4<f32>,
    @location(2) gEmissiveMetal : vec4<f32>,
    @location(3) outMesh : u32,
    @location(4) outTri : u32,
    @location(5) velocity : vec2<f32>,
};

@fragment
fn fs_main(
    @location(0) clipCurr : vec4<f32>,
    @location(1) clipPrev : vec4<f32>,
    @location(2) @interpolate(flat) triId : u32,
    @location(3) normal : vec3<f32>,
    @location(4) @interpolate(flat) meshIndex : u32,
    @location(5) uv : vec2<f32>,
    @location(6) tangent : vec4<f32>
) -> FSOut {
    let mat = materials[meshIndex];

    // BaseColor（假设纹理为 sRGB 输入）
    let bcIdx = mat.tex0.x;
    let albedoSample = textureSample(baseColorTex[bcIdx], samp, uv);
    let albedo = mat.baseColorFactor.rgb * srgb_to_linear(albedoSample.rgb);

    // MRO
    let ao = mat.mro.z;
    var roughness = mat.mro.y;
    var metallic = mat.mro.x;
    var emissive = mat.emissiveFactor.rgb;

    // MR 贴图：G=Roughness, B=Metallic
    let mrIdx = mat.tex0.y;
    let mrSample = textureSample(metallicRoughnessTex[mrIdx], samp, uv).rgb;
    roughness = clamp(mrSample.g * roughness, 0.04, 1.0);
    metallic = clamp(mrSample.b * metallic, 0.0, 1.0);

    // Occlusion
    let occIdx = mat.tex1.x;
    let occSample = textureSample(occlusionTex[occIdx], samp, uv).r;
    let aoCombined = ao * occSample;

    // Normal map
    let nIdx = mat.tex0.z;
    let nSample = textureSample(normalTex[nIdx], samp, uv).xyz * 2.0 - 1.0;
    let N = normalize(normal);
    let T = normalize(tangent.xyz);
    let B = normalize(cross(N, T) * tangent.w);
    let tbn = mat3x3<f32>(T, B, N);
    let worldNormal = normalize(tbn * nSample);

    // Emissive（假设纹理为 sRGB 输入）
    let eIdx = mat.tex0.w;
    let eSample = textureSample(emissiveTex[eIdx], samp, uv).rgb;
    emissive = emissive + srgb_to_linear(eSample);

    // 速度（屏幕空间）
    let currNdc = clipCurr.xy / clipCurr.w;
    let prevNdc = clipPrev.xy / clipPrev.w;
    let vel = (currNdc - prevNdc) * 0.5; // [-1,1] -> [-0.5,0.5]

    var out : FSOut;
    out.gAlbedoAo = vec4<f32>(albedo, aoCombined);
    out.gNormalRoughness = vec4<f32>(worldNormal, roughness);
    out.gEmissiveMetal = vec4<f32>(emissive, metallic);
    out.outMesh = meshIndex;
    out.outTri = triId;
    out.velocity = vel;
    return out;
}
`;

    const module = device.createShaderModule({ code: shader });

    this.pipeline = device.createRenderPipeline({
      label: "meshlet-gbuffer",
      layout: "auto",
      vertex: {
        module,
        entryPoint: "vs_main",
      },
      fragment: {
        module,
        entryPoint: "fs_main",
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
      // 对齐参考实现：reverse-Z
      depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "greater" },
    });

    const shadowShader = /* wgsl */ `
struct Camera {
    model : mat4x4<f32>,
    viewProj : mat4x4<f32>,
    cameraPos : vec4<f32>,
    prevViewProj : mat4x4<f32>,
    invViewProj : mat4x4<f32>,
    deviceDepthToView : vec4<f32>,
};

struct TriangleDef {
    meshIndex: u32,
    triIndex: u32,
};

struct MeshMeta {
    indexOffset: u32,
};

@group(0) @binding(0) var<uniform> lightVP : mat4x4<f32>;
@group(0) @binding(1) var<uniform> camera : Camera;
@group(0) @binding(2) var<storage, read> triangleDefs : array<TriangleDef>;
@group(0) @binding(3) var<storage, read> meshMeta : array<MeshMeta>;
@group(0) @binding(4) var<storage, read> indices : array<u32>;
@group(0) @binding(5) var<storage, read> positions : array<f32>;

fn read_position(vertex_id: u32) -> vec3<f32> {
    let base = vertex_id * 3u;
    return vec3<f32>(
        positions[base + 0u],
        positions[base + 1u],
        positions[base + 2u],
    );
}

@vertex
fn vs_main(@builtin(vertex_index) vid : u32) -> @builtin(position) vec4<f32> {
    let triListIndex = vid / 3u;
    let corner = vid % 3u;
    let tri = triangleDefs[triListIndex];
    let meta = meshMeta[tri.meshIndex];
    let idx = indices[meta.indexOffset + tri.triIndex * 3u + corner];
    let pos = read_position(idx);
    let world = camera.model * vec4<f32>(pos, 1.0);
    return lightVP * world;
}
`;

    const shadowModule = device.createShaderModule({ code: shadowShader });
    this.shadowPipeline = device.createRenderPipeline({
      label: "shadow-map",
      layout: "auto",
      vertex: { module: shadowModule, entryPoint: "vs_main" },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil: {
        format: "depth32float",
        depthWriteEnabled: true,
        depthCompare: "less",
        depthBias: 2,
        depthBiasSlopeScale: 2,
        depthBiasClamp: 0,
      },
    });
  }

  private createCameraResources(): void {
    const device = this.deviceCtx.device;
    this.cameraBuffer = device.createBuffer({
      label: "camera",
      size: 72 * 4, // model(16)+viewProj(16)+cameraPos(4)+prevViewProj(16)+invViewProj(16)+deviceDepthToView(4)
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
        { binding: 9, resource: { buffer: device.createBuffer({ label: "tmp", size: 80, usage: GPUBufferUsage.STORAGE }) } },
        { binding: 10, resource: this.scene.texBaseColor.getViews() as any },
        { binding: 11, resource: this.scene.texMR.getViews() as any },
        { binding: 12, resource: this.scene.texNormal.getViews() as any },
        { binding: 13, resource: this.scene.texEmissive.getViews() as any },
        { binding: 14, resource: this.scene.texAO.getViews() as any },
        { binding: 15, resource: this.sampler },
      ],
    });
  }

  private updateCamera(camera: CameraUniforms): void {
    const data = new Float32Array(72);
    data.set(camera.model, 0);
    data.set(camera.viewProj, 16);
    data.set(camera.cameraPos, 32);
    data.set(camera.prevViewProj, 36);

    if (!invertMat4(this.invViewProj, camera.viewProj)) {
      this.invViewProj.fill(0);
      this.invViewProj[0] = 1;
      this.invViewProj[5] = 1;
      this.invViewProj[10] = 1;
      this.invViewProj[15] = 1;
    }
    data.set(this.invViewProj, 52);

    // 计算 near/far（reverse-Z：device z=1 是 near，z=0 是 far），用于 view depth 与 clustered 参数
    const camPos = camera.cameraPos;
    const nearWorld = unprojectNdcCenter(this.invViewProj, 1.0);
    const farWorld = unprojectNdcCenter(this.invViewProj, 0.0);
    const fx = nearWorld[0] - camPos[0];
    const fy = nearWorld[1] - camPos[1];
    const fz = nearWorld[2] - camPos[2];
    const fl = Math.hypot(fx, fy, fz);

    let nearDepth = 0.1;
    let farDepth = 1000.0;
    if (Number.isFinite(fl) && fl > 1e-6) {
      const invFl = 1.0 / fl;
      const fwdX = fx * invFl;
      const fwdY = fy * invFl;
      const fwdZ = fz * invFl;
      const ffarX = farWorld[0] - camPos[0];
      const ffarY = farWorld[1] - camPos[1];
      const ffarZ = farWorld[2] - camPos[2];
      nearDepth = fl;
      farDepth = ffarX * fwdX + ffarY * fwdY + ffarZ * fwdZ;
      if (!Number.isFinite(farDepth) || farDepth <= nearDepth + 1e-4) {
        farDepth = nearDepth + 1000.0;
      }
    }

    const t = Math.min(nearDepth, farDepth);
    const r = Math.max(nearDepth, farDepth);
    const denom = Math.max(r - t, 1e-6);
    const B = t / denom;
    const A = (r * t) / denom;
    data.set([B, A, 0, 0], 68);

    // clustered 参数（对齐参考：VL()）
    const nearBias = t + 0.2;
    const c = (r - nearBias * Math.pow(2, (CLUSTER_Z - 1) / 4.06)) / (r - nearBias);
    const x = (1 - c) / nearBias;
    this.deviceCtx.device.queue.writeBuffer(
      this.clusterParamsBuffer,
      0,
      new Float32Array([x, c, 4.06, this.scene.pointLightCount]),
    );

    // 方向光 shadow VP（单张 shadow map，基于相机视锥包围盒）
    const dirLight = this.scene.primaryDirectionalLight;
    if (dirLight) {
      let lx = dirLight.direction[0];
      let ly = dirLight.direction[1];
      let lz = dirLight.direction[2];
      const ll = Math.hypot(lx, ly, lz);
      if (ll > 1e-6) {
        lx /= ll;
        ly /= ll;
        lz /= ll;
      } else {
        lx = 0;
        ly = -1;
        lz = 0;
      }

      // 相机视锥 8 corners（world）
      const cornersNdc: Array<[number, number, number]> = [
        [-1, 1, 1],
        [1, 1, 1],
        [-1, -1, 1],
        [1, -1, 1],
        [-1, 1, 0],
        [1, 1, 0],
        [-1, -1, 0],
        [1, -1, 0],
      ];

      let cx = 0;
      let cy = 0;
      let cz = 0;
      const worldCorners = new Array<[number, number, number]>(8);
      for (let i = 0; i < 8; i++) {
        const ndc = cornersNdc[i];
        transformPointMat4(this.tmp3, this.invViewProj, ndc[0], ndc[1], ndc[2]);
        const wx = this.tmp3[0];
        const wy = this.tmp3[1];
        const wz = this.tmp3[2];
        worldCorners[i] = [wx, wy, wz];
        cx += wx;
        cy += wy;
        cz += wz;
      }
      cx /= 8;
      cy /= 8;
      cz /= 8;

      // 选择 up，避免与光线方向共线
      let upX = 0;
      let upY = 1;
      let upZ = 0;
      const dotUp = Math.abs(lx * upX + ly * upY + lz * upZ);
      if (dotUp > 0.99) {
        upX = 1;
        upY = 0;
        upZ = 0;
      }

      const eye = new Float32Array([cx - lx * r, cy - ly * r, cz - lz * r]);
      const target = new Float32Array([cx, cy, cz]);
      const up = new Float32Array([upX, upY, upZ]);
      lookAtLH(this.shadowView, eye, target, up);

      let minX = Number.POSITIVE_INFINITY;
      let minY = Number.POSITIVE_INFINITY;
      let minZ = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      let maxY = Number.NEGATIVE_INFINITY;
      let maxZ = Number.NEGATIVE_INFINITY;
      for (let i = 0; i < 8; i++) {
        const wc = worldCorners[i];
        transformPointMat4(this.tmp3, this.shadowView, wc[0], wc[1], wc[2]);
        minX = Math.min(minX, this.tmp3[0]);
        minY = Math.min(minY, this.tmp3[1]);
        minZ = Math.min(minZ, this.tmp3[2]);
        maxX = Math.max(maxX, this.tmp3[0]);
        maxY = Math.max(maxY, this.tmp3[1]);
        maxZ = Math.max(maxZ, this.tmp3[2]);
      }

      const padXY = 0.5;
      const padZ = 5.0;
      orthoLH(
        this.shadowProj,
        minX - padXY,
        maxX + padXY,
        minY - padXY,
        maxY + padXY,
        minZ - padZ,
        maxZ + padZ,
      );
      multiplyMat4(this.shadowVP, this.shadowProj, this.shadowView);
      this.deviceCtx.device.queue.writeBuffer(this.shadowVpBuffer, 0, this.shadowVP);
    }

    this.deviceCtx.device.queue.writeBuffer(this.cameraBuffer, 0, data.buffer);
  }

  private drawGBufferPass(encoder: GPUCommandEncoder, gb: GBufferState, clear: boolean): void {
    // 更新绑定（triangleDefs/meshMeta/indices/positions）
    const bcViews = this.scene.texBaseColor.getViews();
    const mrViews = this.scene.texMR.getViews();
    const nrmViews = this.scene.texNormal.getViews();
    const emiViews = this.scene.texEmissive.getViews();
    const aoViews = this.scene.texAO.getViews();
    this.cameraBindGroup = this.deviceCtx.device.createBindGroup({
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.cameraBuffer } },
        { binding: 1, resource: { buffer: this.triangleDefs } },
        { binding: 2, resource: { buffer: this.scene.meshMeta } },
        { binding: 3, resource: { buffer: this.scene.indices.buffer } },
        { binding: 4, resource: { buffer: this.scene.vertices.buffer } },
        { binding: 5, resource: { buffer: this.scene.normals } },
        { binding: 6, resource: { buffer: this.scene.tangents } },
        { binding: 7, resource: { buffer: this.scene.uvs } },
        { binding: 8, resource: { buffer: this.scene.uv1 } },
        { binding: 9, resource: { buffer: this.scene.materials.buffer } },
        { binding: 10, resource: bcViews as any },
        { binding: 11, resource: mrViews as any },
        { binding: 12, resource: nrmViews as any },
        { binding: 13, resource: emiViews as any },
        { binding: 14, resource: aoViews as any },
        { binding: 15, resource: this.sampler },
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
        // reverse-Z：清 0（最远）
        depthClearValue: 0.0,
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
      this.scene.dirLights,
      this.clusterParamsBuffer,
      this.clusterLookupBuffer,
      this.clusterDataBuffer,
      this.scene.pointLights,
      this.shadowDepthTexture.createView(),
      this.shadowSampler,
      this.shadowVpBuffer,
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
  var o:VSOut; o.pos=vec4(pos[vid],0,1); o.uv=vec2(0.5*pos[vid].x+0.5, 0.5-0.5*pos[vid].y); return o;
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

  private drawShadowPass(encoder: GPUCommandEncoder): void {
    if (!this.scene.primaryDirectionalLight) return;

    const bindGroup = this.deviceCtx.device.createBindGroup({
      layout: this.shadowPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.shadowVpBuffer } },
        { binding: 1, resource: { buffer: this.cameraBuffer } },
        { binding: 2, resource: { buffer: this.triangleDefs } },
        { binding: 3, resource: { buffer: this.scene.meshMeta } },
        { binding: 4, resource: { buffer: this.scene.indices.buffer } },
        { binding: 5, resource: { buffer: this.scene.vertices.buffer } },
      ],
    });

    const pass = encoder.beginRenderPass({
      label: "shadow-pass",
      colorAttachments: [],
      depthStencilAttachment: {
        view: this.shadowDepthTexture.createView(),
        depthLoadOp: "clear",
        depthStoreOp: "store",
        depthClearValue: 1.0,
      },
    });
    pass.setPipeline(this.shadowPipeline);
    pass.setBindGroup(0, bindGroup);
    pass.drawIndirect(this.drawIndirect, 0);
    pass.end();
  }
}

function unprojectNdcCenter(invViewProj: Float32Array, deviceZ: number): [number, number, number] {
  const x = 0;
  const y = 0;
  const z = deviceZ;
  const w = 1;
  const m = invViewProj;
  const ox = m[0] * x + m[4] * y + m[8] * z + m[12] * w;
  const oy = m[1] * x + m[5] * y + m[9] * z + m[13] * w;
  const oz = m[2] * x + m[6] * y + m[10] * z + m[14] * w;
  const ow = m[3] * x + m[7] * y + m[11] * z + m[15] * w;
  const invW = ow !== 0 ? 1 / ow : 0;
  return [ox * invW, oy * invW, oz * invW];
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
