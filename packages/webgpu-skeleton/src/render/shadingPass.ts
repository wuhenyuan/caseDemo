/**
 * 简易全屏光照 pass：读取 GBuffer，使用单个方向光做 PBR（GGX 近似），输出到 hdrColor。
 */
const shader = /* wgsl */ `
struct Camera {
    model : mat4x4<f32>,
    viewProj : mat4x4<f32>,
    cameraPos : vec4<f32>,
    prevViewProj : mat4x4<f32>,
};

struct Settings {
    exposure : f32,
};

struct DirLight {
    dir : vec4<f32>;
    color_intensity : vec4<f32>;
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
    out.uv = pos[vid] * 0.5 + vec2(0.5);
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

@fragment
fn fs_main(@location(0) uv : vec2<f32>) -> @location(0) vec4<f32> {
    let albedoAo = textureSample(gAlbedoAo, samp, uv);
    let normalRoughness = textureSample(gNormalRoughness, samp, uv);
    let emissiveMetal = textureSample(gEmissiveMetal, samp, uv);
    let depth = textureLoad(gDepth, vec2<i32>(uv * vec2<f32>(textureDimensions(gDepth))), 0);

    let N = normalize(normalRoughness.xyz);
    let rough = clamp(normalRoughness.w, 0.04, 1.0);
    let metallic = clamp(emissiveMetal.a, 0.0, 1.0);
    let albedo = pow(albedoAo.rgb, vec3(2.2)); // gamma to linear
    let ao = albedoAo.a;
    let emissive = emissiveMetal.rgb;

    // 重建视空间位置（近似：假设视锥线性化不做，这里只用于视角方向）
    let V = normalize(camera.cameraPos.xyz - vec3(0.0,0.0,0.0));

    // 单一方向光（取第0个）
    let L = normalize(-dirLights[0].dir.xyz);
    let lightColor = dirLights[0].color_intensity.rgb * dirLights[0].color_intensity.a;
    let H = normalize(V + L);

    let NdotL = max(dot(N, L), 0.0);
    let NdotV = max(dot(N, V), 0.0);

    let F0 = mix(vec3(0.04), albedo, metallic);
    let F = fresnel_schlick(max(dot(H, V), 0.0), F0);
    let D = distribution_ggx(N, H, rough);
    let G = geometry_smith(N, V, L, rough);

    let numerator = D * G * F;
    let denom = max(4.0 * NdotV * NdotL, 1e-4);
    let spec = numerator / denom;

    let kS = F;
    let kD = (vec3(1.0) - kS) * (1.0 - metallic);
    let diffuse = albedo / 3.14159265;
    let Lo = (kD * diffuse + spec) * NdotL * lightColor;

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
      size: 4,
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
