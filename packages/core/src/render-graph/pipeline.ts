import type { IRenderGraph, RenderContext } from "./types";

export interface IPipeline {
  name: string;
  graph: IRenderGraph;
  compile(): void;
  render(ctx: RenderContext): void;
}

export interface ForwardPipelineOptions {
  enableMSAA?: boolean;
}

export interface DeferredPipelineOptions {
  gbufferCount?: number;
}
