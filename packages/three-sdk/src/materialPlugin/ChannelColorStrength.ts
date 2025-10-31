import type { Material } from "three";

import { MaterialPluginBase } from "./MaterialPluginBase";
import type { MaterialPluginContext, ShaderStage } from "./types";

export class ChannelColorStrengthPlugin extends MaterialPluginBase {
  static readonly type = "ChannelColorStrength";

  private albedoStrength = 1;
  private glowIntensity = 1;

  constructor(
    context: MaterialPluginContext,
    material: Material,
    _object?: unknown
  ) {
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
          stages: ["fragment"] as ShaderStage[],
        },
        {
          name: "glowIntensity_CHANNELCOLORSTRENGTH",
          type: 1,
          value: () => this.glowIntensity,
          stages: ["fragment"] as ShaderStage[],
        },
      ],
    };
  }

  override getCustomCode(stage: ShaderStage) {
    if (stage === "fragment") {
      return {
        CUSTOM_FRAGMENT_MAP_BEFORE: `
          #ifdef CHANNELCOLORSTRENGTH
            diffuseColor.rgb *= albedoStrength_CHANNELCOLORSTRENGTH;
            totalEmissiveRadiance *= glowIntensity_CHANNELCOLORSTRENGTH;
          #endif
        `,
      };
    }
    return null;
  }
}
