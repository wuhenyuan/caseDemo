/**
 * 简易全屏光照 pass：读取 GBuffer，使用单个方向光做 PBR（GGX 近似），输出到 hdrColor。
 */
const shader = /* wgsl */ `
struct Camera {
    model : mat4x4<f32>,
    viewProj : mat4x4<f32>,
    cameraPos : vec4<f32>,
    prevViewProj : mat4x4<f32>,
    invViewProj : mat4x4<f32>,
    deviceDepthToView : vec4<f32>, // x=B, y=A; viewDepth = A/(deviceDepth + B)
};

struct Settings {
    exposure : f32,
};

struct DirLight {
    dir : vec4<f32>,
    color_intensity : vec4<f32>,
};

struct PointLight {
    position_range : vec4<f32>, // xyz + range
    color_intensity : vec4<f32>, // rgb + intensity
};

struct ClusterMeta {
    count : u32,
    offset : u32,
};

@group(0) @binding(0) var gAlbedoAo : texture_2d<f32>;
@group(0) @binding(1) var gNormalRoughness : texture_2d<f32>;
@group(0) @binding(2) var gEmissiveMetal : texture_2d<f32>;
@group(0) @binding(3) var gDepth : texture_depth_2d;
@group(0) @binding(4) var gVelocity : texture_2d<f32>;
@group(0) @binding(5) var samp : sampler;
@group(0) @binding(6) var<uniform> camera : Camera;
@group(0) @binding(7) var<uniform> settings : Settings;
@group(0) @binding(8) var<storage, read> dirLights : array<DirLight>;
@group(0) @binding(9) var<uniform> clusterParams : vec4<f32>; // xyz=cluster params, w=pointLightCount
@group(0) @binding(10) var<storage, read> clusterLookup : array<ClusterMeta>;
@group(0) @binding(11) var<storage, read> clusterData : array<u32>;
@group(0) @binding(12) var<storage, read> pointLights : array<PointLight>;
@group(0) @binding(13) var shadowMap : texture_depth_2d;
@group(0) @binding(14) var shadowSampler : sampler_comparison;
@group(0) @binding(15) var<uniform> lightVP : mat4x4<f32>;

const CLUSTER_X : u32 = 32u;
const CLUSTER_Y : u32 = 18u;
const CLUSTER_Z : u32 = 48u;

fn grid3d_to_index(grid: vec3<u32>, slice_resolution: vec2<u32>) -> u32 {
    return grid.x + (grid.y + grid.z * slice_resolution.y) * slice_resolution.x;
}

fn cluster_depth_to_z_slice(view_depth: f32, params: vec3<f32>) -> u32 {
    var z = u32(max(0.0, log2(max(view_depth, 1e-4) * params.x + params.y) * params.z));
    z = min(z, CLUSTER_Z - 1u);
    return z;
}

fn cluster_metadata_by_position(uv: vec2<f32>, view_depth: f32) -> ClusterMeta {
    let tx = min(u32(uv.x * f32(CLUSTER_X)), CLUSTER_X - 1u);
    let ty = min(u32(uv.y * f32(CLUSTER_Y)), CLUSTER_Y - 1u);
    let tz = cluster_depth_to_z_slice(view_depth, clusterParams.xyz);
    let cluster_index = grid3d_to_index(vec3<u32>(tx, ty, tz), vec2<u32>(CLUSTER_X, CLUSTER_Y));
    return clusterLookup[cluster_index];
}

struct VSOut {
    @builtin(position) position : vec4<f32>,
    @location(0) uv : vec2<f32>,
};

@vertex
fn vs_main(@builtin(vertex_index) vid : u32) -> VSOut {
    var pos = array<vec2<f32>, 3>(
        vec2(-1.0, -1.0),
        vec2( 3.0, -1.0),
        vec2(-1.0,  3.0)
    );
    var out : VSOut;
    out.position = vec4(pos[vid], 0.0, 1.0);
    // uv: (0,0)=左上，与 HZB 的 clip_to_uv 一致
    out.uv = vec2(0.5 * pos[vid].x + 0.5, 0.5 - 0.5 * pos[vid].y);
    return out;
}

fn fresnel_schlick(cosTheta: f32, F0: vec3<f32>) -> vec3<f32> {
    return F0 + (1.0 - F0) * pow(1.0 - cosTheta, 5.0);
}

fn distribution_ggx(N: vec3<f32>, H: vec3<f32>, rough: f32) -> f32 {
    let a = rough * rough;
    let a2 = a * a;
    let NdotH = max(dot(N, H), 0.0);
    let NdotH2 = NdotH * NdotH;
    let denom = (NdotH2 * (a2 - 1.0) + 1.0);
    return a2 / max(3.14159265 * denom * denom, 1e-4);
}

fn geometry_smith(N: vec3<f32>, V: vec3<f32>, L: vec3<f32>, rough: f32) -> f32 {
    let r = rough + 1.0;
    let k = (r * r) / 8.0;
    let NdotV = max(dot(N, V), 0.0);
    let NdotL = max(dot(N, L), 0.0);
    let gv = NdotV / (NdotV * (1.0 - k) + k);
    let gl = NdotL / (NdotL * (1.0 - k) + k);
    return gv * gl;
}

fn clip_to_uv(clip: vec2<f32>) -> vec2<f32> {
    return vec2(0.5 * clip.x + 0.5, 0.5 - 0.5 * clip.y);
}

fn sample_shadow(world_pos: vec3<f32>, N: vec3<f32>, L: vec3<f32>) -> f32 {
    let clip = lightVP * vec4<f32>(world_pos, 1.0);
    if (clip.w <= 0.0) { return 1.0; }

    let ndc = clip.xyz / clip.w;
    if (ndc.x < -1.0 || ndc.x > 1.0 || ndc.y < -1.0 || ndc.y > 1.0 || ndc.z < 0.0 || ndc.z > 1.0) {
        return 1.0;
    }

    let uv = clip_to_uv(ndc.xy);
    let dims = vec2<f32>(textureDimensions(shadowMap));
    let texel = 1.0 / max(dims, vec2<f32>(1.0));

    // slope-scale bias（非常简化版）
    let bias = max(0.0005, 0.002 * (1.0 - max(dot(N, L), 0.0)));
    let depth_ref = ndc.z - bias;

    // 2x2 PCF
    var sum = 0.0;
    sum = sum + textureSampleCompare(shadowMap, shadowSampler, uv + texel * vec2(-0.5, -0.5), depth_ref);
    sum = sum + textureSampleCompare(shadowMap, shadowSampler, uv + texel * vec2( 0.5, -0.5), depth_ref);
    sum = sum + textureSampleCompare(shadowMap, shadowSampler, uv + texel * vec2(-0.5,  0.5), depth_ref);
    sum = sum + textureSampleCompare(shadowMap, shadowSampler, uv + texel * vec2( 0.5,  0.5), depth_ref);
    return sum * 0.25;
}

fn reconstruct_world_position(uv: vec2<f32>, depth: f32) -> vec3<f32> {
    // WebGPU NDC: x,y in [-1,1], y 向上；z in [0,1]
    let ndc = vec4<f32>(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, depth, 1.0);
    let world = camera.invViewProj * ndc;
    return world.xyz / world.w;
}

@fragment
fn fs_main(@location(0) uv : vec2<f32>) -> @location(0) vec4<f32> {
    let albedoAo = textureSample(gAlbedoAo, samp, uv);
    let normalRoughness = textureSample(gNormalRoughness, samp, uv);
    let emissiveMetal = textureSample(gEmissiveMetal, samp, uv);
    let dims = vec2<f32>(textureDimensions(gDepth));
    let coord = vec2<i32>(clamp(uv * dims, vec2<f32>(0.0), dims - vec2<f32>(1.0)));
    let depth = textureLoad(gDepth, coord, 0);

    if (depth == 0.0) {
        // reverse-Z: depth=0 表示远平面（背景）
        return vec4<f32>(0.0, 0.0, 0.0, 1.0);
    }

    let N = normalize(normalRoughness.xyz);
    let rough = clamp(normalRoughness.w, 0.04, 1.0);
    let metallic = clamp(emissiveMetal.a, 0.0, 1.0);
    let albedo = albedoAo.rgb; // GBuffer 已写入线性空间
    let ao = albedoAo.a;
    let emissive = emissiveMetal.rgb;

    // 从 device depth 得到线性 view depth（对齐参考 camera.device_depth_to_view_space）
    let B = camera.deviceDepthToView.x;
    let A = camera.deviceDepthToView.y;
    let view_depth = A / (depth + B);

    // 从深度重建 worldPos，得到视线方向
    let worldPos = reconstruct_world_position(uv, depth);
    let V = normalize(camera.cameraPos.xyz - worldPos);

    let NdotV = max(dot(N, V), 0.0);

    let F0 = mix(vec3(0.04), albedo, metallic);

    var Lo = vec3<f32>(0.0);
    for (var i: u32 = 0u; i < arrayLength(&dirLights); i++) {
        let L = normalize(-dirLights[i].dir.xyz);
        let lightColor = dirLights[i].color_intensity.rgb * dirLights[i].color_intensity.a;
        let H = normalize(V + L);

        let NdotL = max(dot(N, L), 0.0);
        if (NdotL <= 0.0) { continue; }

        let F = fresnel_schlick(max(dot(H, V), 0.0), F0);
        let D = distribution_ggx(N, H, rough);
        let G = geometry_smith(N, V, L, rough);

        let numerator = D * G * F;
        let denom = max(4.0 * NdotV * NdotL, 1e-4);
        let spec = numerator / denom;

        let kS = F;
        let kD = (vec3(1.0) - kS) * (1.0 - metallic);
        let diffuse = albedo / 3.14159265;
        var visibility = 1.0;
        if (i == 0u) {
            visibility = sample_shadow(worldPos, N, L);
        }

        Lo = Lo + (kD * diffuse + spec) * (NdotL * visibility) * lightColor;
    }

    // clustered point lights
    let meta = cluster_metadata_by_position(uv, view_depth);
    let point_count = min(meta.count, u32(clusterParams.w));
    for (var i: u32 = 0u; i < point_count; i++) {
        let light_index = clusterData[meta.offset + i];
        let light = pointLights[light_index];

        let Lvec = light.position_range.xyz - worldPos;
        let dist = length(Lvec);
        let range = max(light.position_range.w, 1e-4);
        if (dist > range) { continue; }

        let L = Lvec / dist;
        let lightColor = light.color_intensity.rgb * light.color_intensity.a;

        // 简单距离衰减（可后续对齐 reference 的 light_getDistanceAttenuation）
        let att = pow(max(0.0, 1.0 - dist / range), 2.0);

        let H = normalize(V + L);
        let NdotL = max(dot(N, L), 0.0);
        if (NdotL <= 0.0) { continue; }

        let F = fresnel_schlick(max(dot(H, V), 0.0), F0);
        let D = distribution_ggx(N, H, rough);
        let G = geometry_smith(N, V, L, rough);

        let numerator = D * G * F;
        let denom = max(4.0 * NdotV * NdotL, 1e-4);
        let spec = numerator / denom;

        let kS = F;
        let kD = (vec3(1.0) - kS) * (1.0 - metallic);
        let diffuse = albedo / 3.14159265;
        Lo = Lo + (kD * diffuse + spec) * (NdotL * att) * lightColor;
    }

    let ambient = albedo * 0.03 * ao;
    let color = ambient + Lo + emissive;

    // 曝光 + Reinhard tonemap
    let exposed = color * settings.exposure;
    let mapped = exposed / (vec3(1.0) + exposed);
    return vec4(pow(mapped, vec3(1.0/2.2)), 1.0);
}
`;

export class ShadingPass {
  private pipeline: GPURenderPipeline;
  private settingsBuffer: GPUBuffer;

  constructor(private readonly device: GPUDevice) {
    this.settingsBuffer = device.createBuffer({
      label: "shading/settings",
      size: 16,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      mappedAtCreation: true,
    });
    new Float32Array(this.settingsBuffer.getMappedRange())[0] = 1.0; // exposure
    this.settingsBuffer.unmap();

    this.pipeline = device.createRenderPipeline({
      label: "pbr-shading",
      layout: "auto",
      vertex: { module: device.createShaderModule({ code: shader }), entryPoint: "vs_main" },
      fragment: {
        module: device.createShaderModule({ code: shader }),
        entryPoint: "fs_main",
        targets: [{ format: "rgba16float" }],
      },
      primitive: { topology: "triangle-list" },
    });
  }

  draw(
    encoder: GPUCommandEncoder,
    dstView: GPUTextureView,
    gAlbedoAo: GPUTextureView,
    gNormalRoughness: GPUTextureView,
    gEmissiveMetal: GPUTextureView,
    depth: GPUTextureView,
    velocity: GPUTextureView,
    sampler: GPUSampler,
    cameraBuffer: GPUBuffer,
    dirLightBuffer: GPUBuffer,
    clusterParamsBuffer: GPUBuffer,
    clusterLookupBuffer: GPUBuffer,
    clusterDataBuffer: GPUBuffer,
    pointLightsBuffer: GPUBuffer,
    shadowMapView: GPUTextureView,
    shadowSampler: GPUSampler,
    lightVpBuffer: GPUBuffer,
  ) {
    const bindGroup = this.device.createBindGroup({
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: gAlbedoAo },
        { binding: 1, resource: gNormalRoughness },
        { binding: 2, resource: gEmissiveMetal },
        { binding: 3, resource: depth },
        { binding: 4, resource: velocity },
        { binding: 5, resource: sampler },
        { binding: 6, resource: { buffer: cameraBuffer } },
        { binding: 7, resource: { buffer: this.settingsBuffer } },
        { binding: 8, resource: { buffer: dirLightBuffer } },
        { binding: 9, resource: { buffer: clusterParamsBuffer } },
        { binding: 10, resource: { buffer: clusterLookupBuffer } },
        { binding: 11, resource: { buffer: clusterDataBuffer } },
        { binding: 12, resource: { buffer: pointLightsBuffer } },
        { binding: 13, resource: shadowMapView },
        { binding: 14, resource: shadowSampler },
        { binding: 15, resource: { buffer: lightVpBuffer } },
      ],
    });
    const pass = encoder.beginRenderPass({
      label: "pbr-shade",
      colorAttachments: [
        {
          view: dstView,
          loadOp: "clear",
          storeOp: "store",
          clearValue: { r: 0, g: 0, b: 0, a: 1 },
        },
      ],
    });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, bindGroup);
    pass.draw(3);
    pass.end();
  }
}
