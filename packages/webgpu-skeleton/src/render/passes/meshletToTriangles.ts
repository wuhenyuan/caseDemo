/**
 * meshlet -> triangle 列表展开。
 * 输入：
 *  - meshletDefs: { meshletIndex, meshIndex }
 *  - meshletData: packed triangle indices，按 meshlet 排列，每个 meshlet 固定 maxTris，空位填 0xffffffff
 *  - meshletMask: 1 表示可见，0 表示剔除
 * 输出：
 *  - triangleDefs: { meshIndex, triIndex }，triIndex 指向原 mesh 中的三角形索引。
 */
const shader = /* wgsl */ `
struct MeshletDef {
    meshletIndex: u32,
    meshIndex: u32,
};

struct TriangleDef {
    meshIndex: u32,
    triIndex: u32,
};

@group(0) @binding(0) var<storage, read> meshletDefs : array<MeshletDef>;
@group(0) @binding(1) var<storage, read> meshletData : array<u32>;
@group(0) @binding(2) var<storage, read> meshletMask : array<u32>;
@group(0) @binding(3) var<storage, read_write> triangleDefs : array<TriangleDef>;
@group(0) @binding(4) var<storage, read_write> counter : atomic<u32>;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid : vec3<u32>) {
    let idx = gid.x;
    if (idx >= arrayLength(&meshletDefs)) { return; }

    if (meshletMask[idx] == 0u) { return; }

    let def = meshletDefs[idx];
    // meshletData 假设按 meshlet 排列：meshletIndex * maxTris + localTri
    // 由于 maxTris 在 WGSL 中未知，依赖调用侧预先裁剪 triangleDefs 大小并传入时约束。
    // 这里简单遍历固定 64 次，遇到 0xffffffff 则提前退出。
    let base = def.meshletIndex * 64u;
    for (var i: u32 = 0u; i < 64u; i++) {
        let tri = meshletData[base + i];
        if (tri == 0xffffffffu) { break; }
        let writeIdx = atomicAdd(&counter, 1u);
        triangleDefs[writeIdx].meshIndex = def.meshIndex;
        triangleDefs[writeIdx].triIndex = tri;
    }
}
`;

export class MeshletToTrianglesPass {
  private pipeline: GPUComputePipeline;

  constructor(private readonly device: GPUDevice) {
    this.pipeline = device.createComputePipeline({
      label: "meshlet-to-triangles",
      layout: "auto",
      compute: { module: device.createShaderModule({ code: shader }) },
    });
  }

  dispatch(
    encoder: GPUCommandEncoder,
    meshletDefBuffer: GPUBuffer,
    meshletDefCount: number,
    meshletDataBuffer: GPUBuffer,
    meshletMaskBuffer: GPUBuffer,
    triangleDefBuffer: GPUBuffer,
    counterBuffer: GPUBuffer,
  ) {
    if (meshletDefCount === 0) return;
    const bindGroup = this.device.createBindGroup({
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: meshletDefBuffer } },
        { binding: 1, resource: { buffer: meshletDataBuffer } },
        { binding: 2, resource: { buffer: meshletMaskBuffer } },
        { binding: 3, resource: { buffer: triangleDefBuffer } },
        { binding: 4, resource: { buffer: counterBuffer } },
      ],
    });
    const pass = encoder.beginComputePass({ label: "meshlet-to-triangles" });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, bindGroup);
    pass.dispatchWorkgroups(Math.ceil(meshletDefCount / 64));
    pass.end();
  }
}
