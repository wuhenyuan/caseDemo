import type { Material } from "three";

import { MaterialPluginBase } from "./MaterialPluginBase";
import type { MaterialPluginContext, ShaderStage } from "./types";

export class ChannelColorStrengthPlugin extends MaterialPluginBase {
  static readonly type = "ChannelColorStrength";

  private albedoStrength = 1;
  private glowIntensity = 1;

  constructor(context: MaterialPluginContext, material: Material) {
    super(context, material, "ChannelColorStrengthPlugin", 200, {
      CHANNELCOLORSTRENGTH: false,
    });
    this.isEnabled = true;
  }

  setAlbedoStrength(value: number): void {
    this.albedoStrength = value;
  }

  setGlowIntensity(value: number): void {
    this.glowIntensity = value;
  }

  override prepareDefines(defines: Record<string, unknown>): void {
    defines.CHANNELCOLORSTRENGTH = this.isEnabled;
  }

  override getUniforms() {
    return {
      uniforms: [
        {
          name: "albedoStrength_CHANNELCOLORSTRENGTH",
          type: 1,
          value: () => this.albedoStrength,
          stages: ["fragment"],
        },
        {
          name: "glowIntensity_CHANNELCOLORSTRENGTH",
          type: 1,
          value: () => this.glowIntensity,
          stages: ["fragment"],
        },
      ],
    };
  }

  override getCustomCode(stage: ShaderStage) {
    if (stage === "fragment") {
      return {
        CUSTOM_MAIN_BEGIN: `
          #ifdef CHANNELCOLORSTRENGTH
            diffuse *= albedoStrength_CHANNELCOLORSTRENGTH;
            emissive *= glowIntensity_CHANNELCOLORSTRENGTH;
          #endif
        `,
      };
    }
    return null;
  }
}
