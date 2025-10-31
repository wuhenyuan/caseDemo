import type { Material } from "three";
import { Matrix3 as Matrix3Class } from "three";

import { MaterialPluginBase } from "./MaterialPluginBase";
import type { MaterialPluginContext, ShaderStage } from "./types";

export class WaterRipplingPlugin extends MaterialPluginBase {
  static readonly type = "WaterRippling";

  private secondsSinceCreated = 0;
  private rainStrength = 0;
  private speed = 0.003;

  constructor(
    context: MaterialPluginContext,
    material: Material,
    _object?: unknown
  ) {
    super(context, material, "WaterRipplingPlugin", 998, {
      WATERRIPPLING: false,
    });
    this.isEnabled = true;
  }

  setSpeed(value: number): void {
    this.speed = value;
  }

  setRainStrength(value: number): void {
    this.rainStrength = value;
  }

  override prepareDefines(defines: Record<string, unknown>): void {
    defines.WATERRIPPLING = this.isEnabled;
  }

  override update(deltaSeconds: number): void {
    this.secondsSinceCreated += deltaSeconds * this.speed * 60;
  }

  override getUniforms() {
    return {
      uniforms: [
        {
          name: "iTime_WaterRippling",
          type: 1,
          value: () => this.secondsSinceCreated,
          stages: ["fragment"] as ShaderStage[],
        },
        {
          name: "rainStrength_WaterRippling",
          type: 1,
          value: () => this.rainStrength,
          stages: ["fragment"] as ShaderStage[],
        },
        {
          name: "cameraNormalMatrix",
          type: 9,
          value: () => {
            const m = new Matrix3Class();
            return m.getNormalMatrix(this.context.camera.matrixWorldInverse);
          },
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
        CUSTOM_FRAGMENT_NORMALMAP_AFTER: `#include <water_fragment_normalmap_after>`,
      };
    }
    return null;
  }
}
