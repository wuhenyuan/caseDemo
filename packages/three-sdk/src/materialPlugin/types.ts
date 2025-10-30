import type { Camera, Scene, WebGLRenderer } from "three";

export type ShaderStage = "vertex" | "fragment";

export interface MaterialPluginContext {
  renderer: WebGLRenderer;
  scene: Scene;
  camera: Camera;
  updateTicker: (id: string, cb: (dt: number) => void) => void;
  removeTicker: (id: string) => void;
  object?: unknown;
}

export interface PluginUniform {
  name: string;
  type: number | string;
  value: () => unknown;
  stages?: ShaderStage[];
}

export interface PluginUniformBundle {
  uniforms: PluginUniform[];
}

export interface ShaderInjectionPoints {
  [point: string]: string;
}

export interface PluginRegistryEntry {
  type: string;
}
