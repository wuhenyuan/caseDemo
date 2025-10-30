import type { Material, Texture, Vector2Tuple } from "three";
import { Vector2 } from "three";

import { MaterialPluginBase } from "./MaterialPluginBase";
import type { MaterialPluginContext, ShaderStage } from "./types";

const resolutionHelper = new Vector2();
const cameraNearFar = new Vector2();

export class WaterPlugin extends MaterialPluginBase {
  static readonly type = "Water";

  rampTexture?: Texture;
  level0FoamTexture?: Texture;
  level1FoamTexture?: Texture;
  deltaZTexture?: Texture;

  foamWidth = 0;
  depthEffectFactor = 0.5;

  constructor(context: MaterialPluginContext, material: Material) {
    super(context, material, "WaterPlugin", 998, {
      WATER: false,
    });
    this.isEnabled = true;
  }

  override prepareDefines(defines: Record<string, unknown>): void {
    defines.WATER = this.isEnabled;
  }

  override getUniforms() {
    console.log("[WaterPlugin] getUniforms", {
      ramp: !!this.rampTexture,
      foam0: !!this.level0FoamTexture,
      foam1: !!this.level1FoamTexture,
      deltaZ: !!this.deltaZTexture,
    });
    return {
      uniforms: [
        {
          name: "iTime_Water",
          type: 1,
          value: () => this.context.renderer.info.render.frame,
          stages: ["fragment"],
        },
        {
          name: "iResolution_Water",
          type: 2,
          value: () =>
            this.context.renderer
              .getSize(resolutionHelper)
              .toArray() as Vector2Tuple,
          stages: ["fragment"],
        },
        {
          name: "cameraNearFar_Water",
          type: 2,
          value: () =>
            cameraNearFar
              .set(this.context.camera.near, this.context.camera.far)
              .toArray() as Vector2Tuple,
          stages: ["fragment"],
        },
        {
          name: "foamWidth_Water",
          type: 1,
          value: () => this.foamWidth,
          stages: ["fragment"],
        },
        {
          name: "depthEffectFactor_Water",
          type: 1,
          value: () => this.depthEffectFactor,
          stages: ["fragment"],
        },
        {
          name: "deltaZSampler_Water",
          type: 455,
          value: () => this.deltaZTexture,
          stages: ["fragment"],
        },
        {
          name: "level0FoamSampler_Water",
          type: 455,
          value: () => this.level0FoamTexture,
          stages: ["fragment"],
        },
        {
          name: "level1FoamSampler_Water",
          type: 455,
          value: () => this.level1FoamTexture,
          stages: ["fragment"],
        },
        {
          name: "rampTexture_Water",
          type: 455,
          value: () => this.rampTexture,
          stages: ["fragment"],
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
        CUSTOM_FRAGMENT_MAP_BEFORE: `#include <water_fragment_map_before>`,
      };
    }
    return null;
  }
}
