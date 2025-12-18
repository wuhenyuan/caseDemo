/**
 * Lightweight GBuffer used by the skeleton renderer.
 * Step 1/2: holds visibility buffers (mesh/triangle ids) + depth.
 */
export interface GBufferTextures {
  depth: GPUTexture;
  gAlbedoAo: GPUTexture;
  gNormalRoughness: GPUTexture;
  gEmissiveMetal: GPUTexture;
  visibilityMesh: GPUTexture;
  visibilityTri: GPUTexture;
  velocity: GPUTexture;
  // 可选最终颜色缓存（后处理输出到 swapchain 前）
  hdrColor: GPUTexture;
}

export interface GBufferState extends GBufferTextures {
  width: number;
  height: number;
}

export class GBuffer {
  private state: GBufferState | null = null;

  constructor(
    private readonly device: GPUDevice,
  ) {}

  get textures(): GBufferState {
    if (!this.state) {
      throw new Error("GBuffer not initialized");
    }
    return this.state;
  }

  /**
   * Ensure textures exist for the requested size (recreate if size changed).
   */
  ensureSize(width: number, height: number): GBufferState {
    const needsRecreate =
      !this.state || this.state.width !== width || this.state.height !== height;

    if (!needsRecreate) {
      return this.state!;
    }

    this.state?.depth.destroy();
    this.state?.gAlbedoAo.destroy();
    this.state?.gNormalRoughness.destroy();
    this.state?.gEmissiveMetal.destroy();
    this.state?.visibilityMesh.destroy();
    this.state?.visibilityTri.destroy();
    this.state?.velocity.destroy();
    this.state?.hdrColor.destroy();

    const depth = this.device.createTexture({
      label: "gbuffer/depth",
      size: [width, height],
      format: "depth32float",
      usage:
        GPUTextureUsage.RENDER_ATTACHMENT |
        GPUTextureUsage.TEXTURE_BINDING |
        GPUTextureUsage.COPY_SRC,
    });

    const gAlbedoAo = this.device.createTexture({
      label: "gbuffer/albedo-ao",
      size: [width, height],
      format: "rgba16float",
      usage:
        GPUTextureUsage.RENDER_ATTACHMENT |
        GPUTextureUsage.TEXTURE_BINDING |
        GPUTextureUsage.STORAGE_BINDING,
    });

    const gNormalRoughness = this.device.createTexture({
      label: "gbuffer/normal-roughness",
      size: [width, height],
      format: "rgba16float",
      usage:
        GPUTextureUsage.RENDER_ATTACHMENT |
        GPUTextureUsage.TEXTURE_BINDING |
        GPUTextureUsage.STORAGE_BINDING,
    });

    const gEmissiveMetal = this.device.createTexture({
      label: "gbuffer/emissive-metal",
      size: [width, height],
      format: "rgba16float",
      usage:
        GPUTextureUsage.RENDER_ATTACHMENT |
        GPUTextureUsage.TEXTURE_BINDING |
        GPUTextureUsage.STORAGE_BINDING,
    });

    const hdrColor = this.device.createTexture({
      label: "gbuffer/hdrColor",
      size: [width, height],
      format: "rgba16float",
      usage:
        GPUTextureUsage.RENDER_ATTACHMENT |
        GPUTextureUsage.TEXTURE_BINDING |
        GPUTextureUsage.COPY_SRC |
        GPUTextureUsage.STORAGE_BINDING,
    });

    const visibilityMesh = this.device.createTexture({
      label: "gbuffer/visibility-mesh",
      size: [width, height],
      format: "r32uint",
      usage:
        GPUTextureUsage.RENDER_ATTACHMENT |
        GPUTextureUsage.TEXTURE_BINDING |
        GPUTextureUsage.COPY_SRC,
    });

    const visibilityTri = this.device.createTexture({
      label: "gbuffer/visibility-tri",
      size: [width, height],
      format: "r32uint",
      usage:
        GPUTextureUsage.RENDER_ATTACHMENT |
        GPUTextureUsage.TEXTURE_BINDING |
        GPUTextureUsage.COPY_SRC,
    });

    const velocity = this.device.createTexture({
      label: "gbuffer/velocity",
      size: [width, height],
      format: "rg16float",
      usage:
        GPUTextureUsage.RENDER_ATTACHMENT |
        GPUTextureUsage.TEXTURE_BINDING |
        GPUTextureUsage.COPY_SRC,
    });

    this.state = {
      width,
      height,
      depth,
      gAlbedoAo,
      gNormalRoughness,
      gEmissiveMetal,
      visibilityMesh,
      visibilityTri,
      velocity,
      hdrColor,
    };

    return this.state;
  }
}
