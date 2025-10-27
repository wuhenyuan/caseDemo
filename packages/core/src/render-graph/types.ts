// Minimal render-graph interfaces for initial scaffolding

export type TextureHandle = string;

export interface Attachment {
  name: string;
  handle: TextureHandle;
}

export interface PassBuilder {
  // For future resource declarations; no-op in minimal impl
  read(_attachment: Attachment): void;
  write(_attachment: Attachment): void;
}

export interface RenderContext {
  deltaSeconds: number;
  // Backend-specific fields may be present in concrete implementations
  // and can be accessed via type narrowing in each SDK implementation.
}

export interface IRenderPass {
  name: string;
  setup?(builder: PassBuilder): void;
  execute(ctx: RenderContext): void;
}

export interface IRenderGraph {
  addPass(pass: IRenderPass): void;
  compile(): void;
  execute(ctx: RenderContext): void;
}
