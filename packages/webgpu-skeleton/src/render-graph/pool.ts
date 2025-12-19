import type { BufferDesc, TextureDesc2D } from "./types.js";

type TextureKey = string;
type BufferKey = string;

function makeTextureKey(desc: TextureDesc2D): TextureKey {
  const mip = desc.mipLevelCount ?? 1;
  const sample = desc.sampleCount ?? 1;
  return `${desc.width}x${desc.height}|${desc.format}|${desc.usage}|m${mip}|s${sample}`;
}

function makeBufferKey(desc: BufferDesc): BufferKey {
  return `${desc.usage}`;
}

export class TexturePool {
  private free = new Map<TextureKey, GPUTexture[]>();

  constructor(private readonly device: GPUDevice) {}

  acquire2D(desc: TextureDesc2D): { key: TextureKey; texture: GPUTexture } {
    const key = makeTextureKey(desc);
    const list = this.free.get(key);
    const tex = list?.pop();
    if (tex) return { key, texture: tex };

    const texture = this.device.createTexture({
      label: desc.label ?? `rg/tex/${key}`,
      size: [desc.width, desc.height, 1],
      format: desc.format,
      usage: desc.usage,
      mipLevelCount: desc.mipLevelCount ?? 1,
      sampleCount: desc.sampleCount ?? 1,
    });
    return { key, texture };
  }

  release(key: TextureKey, texture: GPUTexture) {
    const list = this.free.get(key);
    if (list) list.push(texture);
    else this.free.set(key, [texture]);
  }

  destroy() {
    for (const list of this.free.values()) list.forEach((t) => t.destroy());
    this.free.clear();
  }
}

export class BufferPool {
  private free = new Map<BufferKey, GPUBuffer[]>();

  constructor(private readonly device: GPUDevice) {}

  acquire(desc: BufferDesc): { key: BufferKey; buffer: GPUBuffer } {
    const key = makeBufferKey(desc);
    const list = this.free.get(key);
    if (list && list.length > 0) {
      // 取一个足够大的 buffer
      for (let i = 0; i < list.length; i++) {
        const buf = list[i];
        if (buf.size >= desc.size) {
          list.splice(i, 1);
          return { key, buffer: buf };
        }
      }
      const buf = list.pop()!;
      return { key, buffer: buf };
    }

    const buffer = this.device.createBuffer({
      label: desc.label ?? "rg/buf",
      size: desc.size,
      usage: desc.usage,
    });
    return { key, buffer };
  }

  release(key: BufferKey, buffer: GPUBuffer) {
    const list = this.free.get(key);
    if (list) list.push(buffer);
    else this.free.set(key, [buffer]);
  }

  destroy() {
    for (const list of this.free.values()) list.forEach((b) => b.destroy());
    this.free.clear();
  }
}
