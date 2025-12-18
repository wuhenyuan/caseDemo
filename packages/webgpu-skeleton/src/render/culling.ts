import { QUERY_DEPTH_WGSL } from "./hzb.js";

/**
 * Triangle-level HZB culler (no meshlets).
 * Input buffer layout (std140-like):
 * struct Bounds { min: vec4<f32>; max: vec4<f32>; } per triangle in clip space.
 * Output buffer: u32 mask (1 = keep, 0 = culled).
 */
const cullShader = /* wgsl */ `
${QUERY_DEPTH_WGSL}

struct Bounds {
    minp : vec4<f32>,
    maxp : vec4<f32>,
};

@group(0) @binding(0) var<storage, read> inBounds : array<Bounds>;
@group(0) @binding(1) var<storage, read_write> outMask : array<u32>;
@group(0) @binding(2) var hzbTex : texture_2d<f32>;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid : vec3<u32>) {
    let idx = gid.x;
    if (idx >= arrayLength(&inBounds)) { return; }
    let b = inBounds[idx];
    let delta = query_depth_from_screen_space_bb(b.minp.xyz, b.maxp.xyz, hzbTex);
    outMask[idx] = select(1u, 0u, delta < 0.0);
}
`;

export class TriangleCuller {
  private pipeline: GPUComputePipeline;

  constructor(private readonly device: GPUDevice) {
    this.pipeline = device.createComputePipeline({
      label: "triangle-hzb-cull",
      layout: "auto",
      compute: { module: device.createShaderModule({ code: cullShader }) },
    });
  }

  /**
   * Dispatch culling. Caller owns creation/filling of bounds and output buffers.
   * @param triangleCount number of entries in bounds/mask buffers
   */
  cull(
    encoder: GPUCommandEncoder,
    hzbTexture: GPUTexture,
    triangleCount: number,
    boundsBuffer: GPUBuffer,
    maskBuffer: GPUBuffer,
  ): void {
    if (triangleCount === 0) return;

    const bindGroup = this.device.createBindGroup({
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: boundsBuffer } },
        { binding: 1, resource: { buffer: maskBuffer } },
        { binding: 2, resource: hzbTexture.createView() },
      ],
    });

    const pass = encoder.beginComputePass({ label: "triangle-cull" });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, bindGroup);
    pass.dispatchWorkgroups(Math.ceil(triangleCount / 64));
    pass.end();
  }
}
