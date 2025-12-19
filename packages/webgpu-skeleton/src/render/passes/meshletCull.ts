import { QUERY_DEPTH_WGSL } from "../hzb.js";

/**
 * meshlet 级 HZB 剔除：将包围盒投影到 clip，再用 HZB 测试。
 * 输入：meshletDefs（meshletIndex, meshIndex），bounds（min/max），当前 camera VP 矩阵。
 * 输出：mask（1=可见，0=遮挡）。
 */
const shader = /* wgsl */ `
${QUERY_DEPTH_WGSL}

struct MeshletDef {
    meshletIndex: u32,
    meshIndex: u32,
};

struct Bounds {
    minp: vec4<f32>,
    maxp: vec4<f32>,
};

struct Camera {
    model : mat4x4<f32>,
    viewProj : mat4x4<f32>,
};

@group(0) @binding(0) var<storage, read> meshletDefs : array<MeshletDef>;
// 每 meshlet: [minX,minY,minZ,maxX,maxY,maxZ] (6x f32)，紧密排列
@group(0) @binding(1) var<storage, read> meshletBounds : array<f32>;
@group(0) @binding(2) var<storage, read_write> outMask : array<u32>;
@group(0) @binding(3) var<uniform> camera : Camera;
@group(0) @binding(4) var hzbTex : texture_2d<f32>;

fn load_bounds(idx: u32) -> Bounds {
    let base = idx * 6u;
    let minv = vec4<f32>(
        meshletBounds[base + 0u],
        meshletBounds[base + 1u],
        meshletBounds[base + 2u],
        1.0
    );
    let maxv = vec4<f32>(
        meshletBounds[base + 3u],
        meshletBounds[base + 4u],
        meshletBounds[base + 5u],
        1.0
    );
    return Bounds(minv, maxv);
}

fn project_aabb(bb: Bounds, m: mat4x4<f32>) -> Bounds {
    var pb_min = vec3<f32>(1e9, 1e9, 1e9);
    var pb_max = vec3<f32>(-1e9, -1e9, -1e9);
    for (var i: u32 = 0u; i < 8u; i++) {
        let corner = vec3<f32>(
            select(bb.minp.x, bb.maxp.x, (i & 1u) != 0u),
            select(bb.minp.y, bb.maxp.y, (i & 2u) != 0u),
            select(bb.minp.z, bb.maxp.z, (i & 4u) != 0u)
        );
        let clip = m * vec4<f32>(corner, 1.0);
        if (clip.w <= 0.0) { continue; }
        let ndc = clip.xyz / clip.w;
        pb_min = min(pb_min, ndc);
        pb_max = max(pb_max, ndc);
    }
    return Bounds(vec4(pb_min, 1.0), vec4(pb_max, 1.0));
}

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid : vec3<u32>) {
    let idx = gid.x;
    if (idx >= arrayLength(&meshletDefs)) { return; }
    let def = meshletDefs[idx];
    let bb = load_bounds(def.meshletIndex);
    let clipBounds = project_aabb(bb, camera.viewProj * camera.model);
    let delta = query_depth_from_screen_space_bb(clipBounds.minp.xyz, clipBounds.maxp.xyz, hzbTex);
    outMask[idx] = select(1u, 0u, delta < 0.0);
}
`;

export class MeshletCullPass {
  private pipeline: GPUComputePipeline;

  constructor(private readonly device: GPUDevice) {
    this.pipeline = device.createComputePipeline({
      label: "meshlet-cull",
      layout: "auto",
      compute: { module: device.createShaderModule({ code: shader }) },
    });
  }

  dispatch(
    encoder: GPUCommandEncoder,
    meshletDefBuffer: GPUBuffer,
    meshletDefCount: number,
    boundsBuffer: GPUBuffer,
    maskBuffer: GPUBuffer,
    cameraBuffer: GPUBuffer,
    hzbTexture: GPUTexture,
  ) {
    if (meshletDefCount === 0) return;
    const bindGroup = this.device.createBindGroup({
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: meshletDefBuffer } },
        { binding: 1, resource: { buffer: boundsBuffer } },
        { binding: 2, resource: { buffer: maskBuffer } },
        { binding: 3, resource: { buffer: cameraBuffer } },
        { binding: 4, resource: hzbTexture.createView() },
      ],
    });
    const pass = encoder.beginComputePass({ label: "meshlet-cull" });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, bindGroup);
    pass.dispatchWorkgroups(Math.ceil(meshletDefCount / 256));
    pass.end();
  }
}
