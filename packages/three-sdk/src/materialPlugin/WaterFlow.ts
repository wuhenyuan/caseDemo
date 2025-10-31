import type { Material, Matrix4, Texture } from "three";
import { Matrix4 as Matrix4Class } from "three";

import { MaterialPluginBase } from "./MaterialPluginBase";
import type { MaterialPluginContext, ShaderStage } from "./types";

export class WaterFlowPlugin extends MaterialPluginBase {
  static readonly type = "WaterFlow";
  static readonly defaultTextureMatrix: Matrix4 = new Matrix4Class();

  private speed = 0.003;
  private useFlowMap = false;
  private normalMixLevel = 0.6;

  flowMap?: Texture;
  flowMapMatrix?: Matrix4;

  constructor(
    context: MaterialPluginContext,
    material: Material,
    _object?: unknown
  ) {
    super(context, material, "WaterFlowPlugin", 200, {
      WATERFLOW: false,
      USEFLOWMAP: false,
    });
    this.isEnabled = true;
  }

  setSpeed(value: number): void {
    this.speed = value;
  }

  setUseFlowMap(value: boolean): void {
    this.useFlowMap = value;
  }

  setNormalMixLevel(value: number): void {
    this.normalMixLevel = Math.min(Math.max(value, 0.5), 1);
  }

  override onEnabledChanged(enabled: boolean): void {
    if (!enabled) return;
    // Additional logic (animation toggles) can be added here
  }

  override prepareDefines(defines: Record<string, unknown>): void {
    defines.WATERFLOW = this.isEnabled;
    defines.USEFLOWMAP = this.isEnabled && this.useFlowMap;
  }

  override getUniforms() {
    return {
      uniforms: [
        {
          name: "normalMixLevel_WaterFlow",
          type: 1,
          value: () => this.normalMixLevel,
          stages: ["fragment"] as ShaderStage[],
        },
        {
          name: "iTime_WaterFlow",
          type: 1,
          value: () => this.context.renderer.info.render.frame,
          stages: ["fragment"] as ShaderStage[],
        },
        {
          name: "speed_WaterFlow",
          type: 1,
          value: () => this.speed,
          stages: ["fragment"] as ShaderStage[],
        },
        {
          name: "vFlowTextureMatrix_WaterFlow",
          type: 16,
          value: () =>
            this.flowMapMatrix ?? WaterFlowPlugin.defaultTextureMatrix,
        },
        {
          name: "flowmap_WaterFlow",
          type: 455,
          value: () => this.flowMap,
          stages: ["fragment"] as ShaderStage[],
        },
      ],
    };
  }

  override getCustomCode(stage: ShaderStage) {
    if (stage === "vertex") {
      return {
        CUSTOM_DEFINITIONS: `#include <water_vertex_definitions>`,
        CUSTOM_MAIN_END: `#include <water_vertex_main_end>`,
      };
    }
    if (stage === "fragment") {
      return {
        CUSTOM_DEFINITIONS: `#include <water_fragment_definitions>`,
        CUSTOM_MAIN_BEGIN: `#include <water_fragment_main_begin>`,
        CUSTOM_FRAGMENT_NORMALMAP_AFTER: `#include <water_fragment_normalmap_after>`,
      };
    }
    return null;
  }
}
