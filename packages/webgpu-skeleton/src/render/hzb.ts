/**
 * Hierarchical Z Buffer builder (min/max) for step 3.
 * Provides:
 * - createTarget: allocate RG32F texture with full mip-chain.
 * - build: fill mip chain from a depth32float texture.
 * - QUERY_DEPTH_WGSL: WGSL helper to sample HZB for bounding boxes.
 */
export const QUERY_DEPTH_WGSL = /* wgsl */ `
fn clip_to_uv(clip: vec2<f32>) -> vec2<f32> {
    return vec2(0.5 * clip.x + 0.5, 0.5 - 0.5 * clip.y);
}

fn min4(a: f32, b: f32, c: f32, d: f32) -> f32 {
    return min(min(a, b), min(c, d));
}

fn uv_to_texel_coordinate(uv: vec2<f32>, resolution: vec2<u32>) -> vec2<f32> {
    return vec2<f32>(uv * vec2<f32>(resolution - vec2<u32>(1u, 1u)));
}

fn saturate(v: vec2<f32>) -> vec2<f32> {
    return clamp(v, vec2<f32>(0.0), vec2<f32>(1.0));
}

fn query_depth_from_screen_space_bb(
    pb_min: vec3<f32>,
    pb_max: vec3<f32>,
    hzb: texture_2d<f32>
) -> f32 {
    let n_min = saturate(clip_to_uv(pb_min.xy));
    let n_max = saturate(clip_to_uv(pb_max.xy));

    let bb_dim = abs(n_max - n_min);
    let hzb_size_u = textureDimensions(hzb);
    let bb_dim_hz = bb_dim * vec2<f32>(hzb_size_u);

    let longest_edge = max(bb_dim_hz.x, bb_dim_hz.y);
    let mip_level = min(
        u32(ceil(log2(max(longest_edge, 1.0)))),
        textureNumLevels(hzb) - 1u
    );

    let mip_resolution = hzb_size_u >> vec2(mip_level);
    let p0 = vec2<u32>(uv_to_texel_coordinate(n_min, mip_resolution));
    let p3 = vec2<u32>(uv_to_texel_coordinate(n_max, mip_resolution));
    let p1 = vec2<u32>(p3.x, p0.y);
    let p2 = vec2<u32>(p0.x, p3.y);

    let d0 = textureLoad(hzb, p0, mip_level).x;
    let d1 = textureLoad(hzb, p1, mip_level).x;
    let d2 = textureLoad(hzb, p2, mip_level).x;
    let d3 = textureLoad(hzb, p3, mip_level).x;

    let min_depth = min4(d0, d1, d2, d3);
    return pb_max.z - min_depth;
}
`;

const depthToRgShader = /* wgsl */ `
@group(0) @binding(0) var depthTex : texture_depth_2d;
@group(0) @binding(1) var outTex : texture_storage_2d<rg32float, write>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid : vec3<u32>) {
    let dims = textureDimensions(outTex);
    if (gid.x >= dims.x || gid.y >= dims.y) { return; }

    let maxCoord = vec2<i32>(textureDimensions(depthTex)) - vec2<i32>(1);
    let base = vec2<i32>(gid.xy * 2u);

    // reverse-Z: depth 越大越近
    var minDepth = 1.0;
    var maxDepth = 0.0;
    for (var y: i32 = 0; y < 2; y++) {
        for (var x: i32 = 0; x < 2; x++) {
            let coord = clamp(base + vec2<i32>(x, y), vec2<i32>(0), maxCoord);
            let d = textureLoad(depthTex, coord).x;
            minDepth = min(minDepth, d);
            maxDepth = max(maxDepth, d);
        }
    }
    // 约定：x = 区域最大深度(最近)，y = 区域最小深度(最远)
    textureStore(outTex, vec2<i32>(gid.xy), vec4<f32>(maxDepth, minDepth, 0.0, 0.0));
}
`;

const reduceRgShader = /* wgsl */ `
@group(0) @binding(0) var inTex : texture_2d<f32>;
@group(0) @binding(1) var outTex : texture_storage_2d<rg32float, write>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid : vec3<u32>) {
    let dims = textureDimensions(outTex);
    if (gid.x >= dims.x || gid.y >= dims.y) { return; }

    let maxCoord = vec2<i32>(textureDimensions(inTex)) - vec2<i32>(1);
    let base = vec2<i32>(gid.xy * 2u);

    // inTex: rg32float -> x=near(max), y=far(min)
    var maxDepth = 0.0;
    var minDepth = 1.0;
    for (var y: i32 = 0; y < 2; y++) {
        for (var x: i32 = 0; x < 2; x++) {
            let coord = clamp(base + vec2<i32>(x, y), vec2<i32>(0), maxCoord);
            let v = textureLoad(inTex, coord, 0);
            maxDepth = max(maxDepth, v.x);
            minDepth = min(minDepth, v.y);
        }
    }
    textureStore(outTex, vec2<i32>(gid.xy), vec4<f32>(maxDepth, minDepth, 0.0, 0.0));
}
`;

export class HzbBuilder {
  private pipelineDepthToRg: GPUComputePipeline;
  private pipelineReduceRg: GPUComputePipeline;

  constructor(private readonly device: GPUDevice) {
    this.pipelineDepthToRg = device.createComputePipeline({
      label: "hzb/depth->rg",
      layout: "auto",
      compute: { module: device.createShaderModule({ code: depthToRgShader }) },
    });
    this.pipelineReduceRg = device.createComputePipeline({
      label: "hzb/reduce",
      layout: "auto",
      compute: { module: device.createShaderModule({ code: reduceRgShader }) },
    });
  }

  /**
   * Allocate the HZB texture; mip levels are sized down until 1x1.
   */
  createTarget(width: number, height: number): GPUTexture {
    const mipLevels = Math.floor(Math.log2(Math.max(width, height))) + 1;
    return this.device.createTexture({
      label: "hzb/rg32",
      size: [width, height],
      mipLevelCount: mipLevels,
      format: "rg32float",
      usage:
        GPUTextureUsage.TEXTURE_BINDING |
        GPUTextureUsage.COPY_SRC |
        GPUTextureUsage.STORAGE_BINDING,
    });
  }

  /**
   * Build the full mip chain from the provided depth texture.
   * Depth texture must be depth32float with size = (width,height).
   */
  build(
    encoder: GPUCommandEncoder,
    depthTexture: GPUTexture,
    hzbTexture: GPUTexture,
    width: number,
    height: number,
  ): void {
    const mipLevels = Math.floor(Math.log2(Math.max(width, height))) + 1;

    // mip 0: depth -> rg32 (min/max)
    {
      const bindGroup = this.device.createBindGroup({
        layout: this.pipelineDepthToRg.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: depthTexture.createView() },
          {
            binding: 1,
            resource: hzbTexture.createView({
              baseMipLevel: 0,
              mipLevelCount: 1,
            }),
          },
        ],
      });

      const pass = encoder.beginComputePass({ label: "hzb depth->rg" });
      pass.setPipeline(this.pipelineDepthToRg);
      pass.setBindGroup(0, bindGroup);
      pass.dispatchWorkgroups(
        Math.ceil(width / 8),
        Math.ceil(height / 8),
      );
      pass.end();
    }

    // Subsequent mips: rg32 -> rg32
    let mipWidth = width;
    let mipHeight = height;
    for (let mip = 1; mip < mipLevels; mip++) {
      mipWidth = Math.max(1, Math.floor(mipWidth / 2));
      mipHeight = Math.max(1, Math.floor(mipHeight / 2));

      const bindGroup = this.device.createBindGroup({
        layout: this.pipelineReduceRg.getBindGroupLayout(0),
        entries: [
          {
            binding: 0,
            resource: hzbTexture.createView({
              baseMipLevel: mip - 1,
              mipLevelCount: 1,
            }),
          },
          {
            binding: 1,
            resource: hzbTexture.createView({
              baseMipLevel: mip,
              mipLevelCount: 1,
            }),
          },
        ],
      });

      const pass = encoder.beginComputePass({ label: `hzb reduce mip ${mip}` });
      pass.setPipeline(this.pipelineReduceRg);
      pass.setBindGroup(0, bindGroup);
      pass.dispatchWorkgroups(
        Math.ceil(mipWidth / 8),
        Math.ceil(mipHeight / 8),
      );
      pass.end();
    }
  }
}
