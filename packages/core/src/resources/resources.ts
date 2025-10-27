export type TextureFormat =
  | "rgba8"
  | "rgba16f"
  | "rgba32f"
  | "depth24"
  | "depth32f";

export interface TextureDesc {
  width: number;
  height: number;
  format: TextureFormat;
  mipmaps?: boolean;
}

export interface TextureHandleRef {
  name: string;
}

export interface ITexturePool {
  acquire(desc: TextureDesc): TextureHandleRef;
  release(handle: TextureHandleRef): void;
}

export interface INoiseService {
  getBlueNoise(size: number): TextureHandleRef;
}
