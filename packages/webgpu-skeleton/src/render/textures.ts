/**
 * 简易纹理表，固定容量，使用 binding array 方式绑定。
 * 仅支持 2D 纹理，采样器独立传入。
 */
export class TextureTable {
  private views: GPUTextureView[] = [];
  private capacity: number;
  private defaultView!: GPUTextureView;

  constructor(private readonly device: GPUDevice, capacity = 16) {
    this.capacity = capacity;
    // 默认添加 1x1 白色
    const tex = device.createTexture({
      size: [1, 1],
      format: "rgba8unorm",
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    device.queue.writeTexture(
      { texture: tex },
      new Uint8Array([255, 255, 255, 255]),
      { bytesPerRow: 4 },
      { width: 1, height: 1 },
    );
    this.defaultView = tex.createView();
    this.views.push(this.defaultView);
  }

  /**
   * 添加外部纹理，返回索引。
   */
  addTexture(texture: GPUTexture): number {
    if (this.views.length >= this.capacity) {
      throw new Error("TextureTable capacity reached");
    }
    const idx = this.views.length;
    this.views.push(texture.createView());
    return idx;
  }

  getViews(): GPUTextureView[] {
    // WebGPU 纹理数组绑定通常要求提供完整 count；这里用默认纹理补齐
    const result = new Array<GPUTextureView>(this.capacity);
    for (let i = 0; i < this.capacity; i++) {
      result[i] = this.views[i] ?? this.defaultView;
    }
    return result;
  }
}
