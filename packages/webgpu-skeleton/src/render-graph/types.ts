export type TextureHandle = number & { readonly __brand: "TextureHandle" };
export type BufferHandle = number & { readonly __brand: "BufferHandle" };

export type Transient = boolean;

export interface TextureDesc2D {
  width: number;
  height: number;
  format: GPUTextureFormat;
  usage: GPUTextureUsageFlags;
  mipLevelCount?: number;
  sampleCount?: number;
  label?: string;
}

export interface BufferDesc {
  size: number;
  usage: GPUBufferUsageFlags;
  label?: string;
}

export interface GraphContext {
  device: GPUDevice;
  encoder: GPUCommandEncoder;
  width: number;
  height: number;
  frameIndex: number;
}

export type PassExecute = (ctx: GraphContext, registry: GraphRegistry) => void;

export interface PassNode {
  name: string;
  execute: PassExecute;
}

export interface GraphRegistry {
  getTexture(handle: TextureHandle): GPUTexture;
  getTextureView(handle: TextureHandle, desc?: GPUTextureViewDescriptor): GPUTextureView;
  getBuffer(handle: BufferHandle): GPUBuffer;
}
