/**
 * 实例列表 -> meshlet 列表展开（stage 1/2 合并版）。
 * 输入：instanceMeshes（存储 mesh 索引的 u32 数组），lookup（每个 mesh 的 offset/count）。
 * 输出：meshletDefs（struct { meshletIndex, meshIndex }），写入顺序由原子计数器控制。
 */
const shader = /* wgsl */ `
struct Lookup {
    offset: u32,
    count: u32,
};

struct MeshletDef {
    meshletIndex: u32,
    meshIndex: u32,
};

@group(0) @binding(0) var<storage, read> instanceMeshes : array<u32>;
@group(0) @binding(1) var<storage, read> lookup : array<Lookup>;
@group(0) @binding(2) var<storage, read_write> outDefs : array<MeshletDef>;
@group(0) @binding(3) var<storage, read_write> counter : atomic<u32>;

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid : vec3<u32>) {
    let idx = gid.x;
    if (idx >= arrayLength(&instanceMeshes)) { return; }

    let meshIndex = instanceMeshes[idx];
    if (meshIndex >= arrayLength(&lookup)) { return; }

    let l = lookup[meshIndex];
    for (var i: u32 = 0u; i < l.count; i++) {
        let writeIdx = atomicAdd(&counter, 1u);
        outDefs[writeIdx].meshletIndex = l.offset + i;
        outDefs[writeIdx].meshIndex = meshIndex;
    }
}
`;

export class MeshletExpandPass {
  private pipeline: GPUComputePipeline;

  constructor(private readonly device: GPUDevice) {
    this.pipeline = device.createComputePipeline({
      label: "meshlet-expand",
      layout: "auto",
      compute: { module: device.createShaderModule({ code: shader }) },
    });
  }

  dispatch(
    encoder: GPUCommandEncoder,
    instanceMeshBuffer: GPUBuffer,
    instanceCount: number,
    lookupBuffer: GPUBuffer,
    outDefsBuffer: GPUBuffer,
    counterBuffer: GPUBuffer,
  ) {
    if (instanceCount === 0) return;
    const bindGroup = this.device.createBindGroup({
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: instanceMeshBuffer } },
        { binding: 1, resource: { buffer: lookupBuffer } },
        { binding: 2, resource: { buffer: outDefsBuffer } },
        { binding: 3, resource: { buffer: counterBuffer } },
      ],
    });
    const pass = encoder.beginComputePass({ label: "meshlet-expand" });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, bindGroup);
    pass.dispatchWorkgroups(Math.ceil(instanceCount / 256));
    pass.end();
  }
}
