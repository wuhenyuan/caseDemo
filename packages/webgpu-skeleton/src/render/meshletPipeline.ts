import { MeshletBuffers } from "./meshletResources.js";
import { MeshletExpandPass } from "./passes/meshletExpand.js";
import { MeshletCullPass } from "./passes/meshletCull.js";
import { MeshletToTrianglesPass } from "./passes/meshletToTriangles.js";

/**
 * 将 meshlet 相关 compute pass 串起来的简化流水线。
 * 不负责最终光栅化，仅输出：
 *  - meshletMask：可见标记
 *  - triangleDefs：可见三角形列表（meshIndex, triIndex）
 */
export class MeshletPipeline {
  private expandPass: MeshletExpandPass;
  private cullPass: MeshletCullPass;
  private toTrianglesPass: MeshletToTrianglesPass;

  constructor(private readonly device: GPUDevice) {
    this.expandPass = new MeshletExpandPass(device);
    this.cullPass = new MeshletCullPass(device);
    this.toTrianglesPass = new MeshletToTrianglesPass(device);
  }

  /**
   * 运行 meshlet 扩展 + 剔除 + 三角展开。
   * @param encoder 外部提供的命令编码器
   * @param meshlet GPU 上的 meshlet 数据
   * @param instanceMeshesBuffer 存储实例的 mesh 索引（u32 数组）
   * @param instanceCount 实例数量
   * @param cameraBuffer 相机 UBO（model + viewProj）
   * @param hzbTexture 上一帧或当前帧 HZB
   * @param scratch 预先分配的输出缓冲
   */
  run(options: {
    encoder: GPUCommandEncoder;
    meshlets: MeshletBuffers;
    instanceMeshesBuffer: GPUBuffer;
    instanceCount: number;
    cameraBuffer: GPUBuffer;
    hzbTexture: GPUTexture;
    scratch: {
        meshletDefs: GPUBuffer;
        meshletDefCounter: GPUBuffer;
        meshletMask: GPUBuffer;
        triangleDefs: GPUBuffer;
        triangleCounter: GPUBuffer;
    };
  }) {
    const {
      encoder,
      meshlets,
      instanceMeshesBuffer,
      instanceCount,
      cameraBuffer,
      hzbTexture,
      scratch,
    } = options;

    // 1) 清零计数器
    this.device.queue.writeBuffer(scratch.meshletDefCounter, 0, new Uint32Array([0]));
    this.device.queue.writeBuffer(scratch.triangleCounter, 0, new Uint32Array([0]));

    // 2) 实例 -> meshlet 列表
    this.expandPass.dispatch(
      encoder,
      instanceMeshesBuffer,
      instanceCount,
      meshlets.meshletLookup,
      scratch.meshletDefs,
      scratch.meshletDefCounter,
    );

    // 3) meshlet HZB 剔除（写 mask）
    this.cullPass.dispatch(
      encoder,
      scratch.meshletDefs,
      meshlets.meshletCount,
      meshlets.meshletBounds,
      scratch.meshletMask,
      cameraBuffer,
      hzbTexture,
    );

    // 4) meshlet -> triangle 展开（只针对计数范围，简化为 meshletCount）
    this.toTrianglesPass.dispatch(
      encoder,
      scratch.meshletDefs,
      meshlets.meshletCount,
      meshlets.meshletData,
      scratch.meshletMask,
      scratch.triangleDefs,
      scratch.triangleCounter,
    );
  }
}
