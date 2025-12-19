import type {
  BufferDesc,
  BufferHandle,
  GraphContext,
  GraphRegistry,
  PassNode,
  TextureDesc2D,
  TextureHandle,
} from "./types.js";
import { BufferPool, TexturePool } from "./pool.js";

interface TextureRecord {
  name: string;
  transient: boolean;
  desc: TextureDesc2D;
  texture: GPUTexture;
  poolKey?: string;
}

interface BufferRecord {
  name: string;
  transient: boolean;
  desc: BufferDesc;
  buffer: GPUBuffer;
  poolKey?: string;
}

export class RenderGraph implements GraphRegistry {
  private passes: PassNode[] = [];
  private textures: TextureRecord[] = [];
  private buffers: BufferRecord[] = [];

  private texturePool: TexturePool;
  private bufferPool: BufferPool;

  constructor(private readonly device: GPUDevice) {
    this.texturePool = new TexturePool(device);
    this.bufferPool = new BufferPool(device);
  }

  addPass(name: string, execute: PassNode["execute"]) {
    this.passes.push({ name, execute });
  }

  createTexture2D(name: string, desc: TextureDesc2D, transient = true): TextureHandle {
    const { key, texture } = this.texturePool.acquire2D({ ...desc, label: desc.label ?? name });
    const rec: TextureRecord = { name, transient, desc, texture, poolKey: key };
    const id = this.textures.push(rec) - 1;
    return id as TextureHandle;
  }

  importTexture(name: string, texture: GPUTexture, desc: TextureDesc2D): TextureHandle {
    const rec: TextureRecord = { name, transient: false, desc, texture };
    const id = this.textures.push(rec) - 1;
    return id as TextureHandle;
  }

  createBuffer(name: string, desc: BufferDesc, transient = true): BufferHandle {
    const { key, buffer } = this.bufferPool.acquire({ ...desc, label: desc.label ?? name });
    const rec: BufferRecord = { name, transient, desc, buffer, poolKey: key };
    const id = this.buffers.push(rec) - 1;
    return id as BufferHandle;
  }

  importBuffer(name: string, buffer: GPUBuffer, desc: BufferDesc): BufferHandle {
    const rec: BufferRecord = { name, transient: false, desc, buffer };
    const id = this.buffers.push(rec) - 1;
    return id as BufferHandle;
  }

  getTexture(handle: TextureHandle): GPUTexture {
    const rec = this.textures[handle as unknown as number];
    if (!rec) throw new Error(`Invalid texture handle ${String(handle)}`);
    return rec.texture;
  }

  getTextureView(handle: TextureHandle, desc?: GPUTextureViewDescriptor): GPUTextureView {
    return this.getTexture(handle).createView(desc);
  }

  getBuffer(handle: BufferHandle): GPUBuffer {
    const rec = this.buffers[handle as unknown as number];
    if (!rec) throw new Error(`Invalid buffer handle ${String(handle)}`);
    return rec.buffer;
  }

  execute(frame: Omit<GraphContext, "encoder" | "device"> & { label?: string }) {
    const encoder = this.device.createCommandEncoder({ label: frame.label ?? "render-graph" });
    const ctx: GraphContext = {
      device: this.device,
      encoder,
      width: frame.width,
      height: frame.height,
      frameIndex: frame.frameIndex,
    };
    for (const pass of this.passes) {
      encoder.pushDebugGroup(pass.name);
      pass.execute(ctx, this);
      encoder.popDebugGroup();
    }

    this.device.queue.submit([encoder.finish()]);

    // 释放 transient 资源到池中，供下一帧复用
    for (const t of this.textures) {
      if (!t.transient || !t.poolKey) continue;
      this.texturePool.release(t.poolKey, t.texture);
    }
    for (const b of this.buffers) {
      if (!b.transient || !b.poolKey) continue;
      this.bufferPool.release(b.poolKey, b.buffer);
    }

    this.passes = [];
    this.textures = [];
    this.buffers = [];
  }

  destroy() {
    this.texturePool.destroy();
    this.bufferPool.destroy();
  }
}

