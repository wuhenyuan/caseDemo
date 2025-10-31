import type { Camera, Material, Scene, WebGLRenderer } from "three";

import type { MaterialPluginManager } from "./MaterialPluginManager";
import type {
  MaterialPluginContext,
  PluginUniformBundle,
  ShaderStage,
} from "./types";

export abstract class MaterialPluginBase {
  static readonly type: string = "MaterialPlugin";

  protected readonly material: Material;
  protected readonly context: MaterialPluginContext;
  readonly name: string;
  readonly priority: number;
  protected readonly defines: Record<string, unknown>;
  manager: MaterialPluginManager | null = null;

  private enabled = false;

  protected constructor(
    context: MaterialPluginContext,
    material: Material,
    name: string,
    priority = 999,
    defines: Record<string, unknown> = {}
  ) {
    this.context = context;
    this.material = material;
    this.name = name;
    this.priority = priority;
    this.defines = { ...defines };
  }

  collectDefines(target: Record<string, unknown>): void {
    Object.assign(target, this.defines);
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  prepareDefines(_defines: Record<string, unknown>): void {}

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  update(_deltaSeconds: number): void {}

  getCustomCode(_stage: ShaderStage): Partial<Record<string, string>> | null {
    return null;
  }

  getUniforms(): PluginUniformBundle | null {
    return null;
  }

  setManager(manager: MaterialPluginManager): void {
    this.manager = manager;
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  set isEnabled(value: boolean) {
    if (this.enabled === value) return;
    this.enabled = value;
    this.onEnabledChanged(value);
    this.manager?.handlePluginEnabledChange(this);
  }

  protected onEnabledChanged(_enabled: boolean): void {}

  protected get renderer(): WebGLRenderer {
    return this.context.renderer;
  }

  protected get scene(): Scene {
    return this.context.scene;
  }

  protected get camera(): Camera {
    return this.context.camera;
  }

  dispose(): void {
    this.manager?.deactivate(this);
  }
}

export type MaterialPluginConstructor<
  T extends MaterialPluginBase = MaterialPluginBase
> = {
  readonly type: string;
  new (context: MaterialPluginContext, material: Material, object?: unknown): T;
};

export type { MaterialPluginContext } from "./types";
