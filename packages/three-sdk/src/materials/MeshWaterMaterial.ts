import {
  MeshStandardMaterial,
  type MeshStandardMaterialParameters,
  RepeatWrapping,
  CanvasTexture,
  Color,
  Texture,
  TextureLoader,
  ShaderChunk,
} from "three";

import defaultFlowMapUrl from "../assets/water/defaultFlowMap.png";
import level0FoamTextureUrl from "../assets/water/level0FoamTexture.jpg";
import level1FoamTextureUrl from "../assets/water/level1FoamTexture.png";
import { RegisterMaterialPlugin } from "../materialPlugin/RegisterMaterialPlugin";
import type { MaterialPluginContext } from "../materialPlugin";
import type { MaterialPluginManager } from "../materialPlugin/MaterialPluginManager";
import { CorePlugin } from "../materialPlugin/Core";
import { ChannelColorStrengthPlugin } from "../materialPlugin/ChannelColorStrength";
import { WaterFlowPlugin } from "../materialPlugin/WaterFlow";
import { WaterRipplingPlugin } from "../materialPlugin/WaterRippling";
import { WaterPlugin } from "../materialPlugin/Water";
import waterVertexDefs from "@shaders/water/waterVertexDefs.glsl?raw";
import waterVertexMainEnd from "@shaders/water/waterVertexMainEnd.glsl?raw";
import waterFragmentDefs from "@shaders/water/waterFragmentDefs.glsl?raw";
import waterFragmentMainBegin from "@shaders/water/waterFragmentMainBegin.glsl?raw";
import waterFragmentNormalMapAfter from "@shaders/water/waterFragmentNormalMapAfter.glsl?raw";
import waterFragmentMapBefore from "@shaders/water/plugins/Water/fragmentMapBefore.glsl?raw";

const WATER_SHADER_INITIALISED = Symbol.for("__water_shader_injected__");
const shaderChunkAny = ShaderChunk as unknown as Record<string, unknown> & {
  [WATER_SHADER_INITIALISED]?: boolean;
};

if (!shaderChunkAny[WATER_SHADER_INITIALISED]) {
  shaderChunkAny[WATER_SHADER_INITIALISED] = true;
  ShaderChunk["water_vertex_definitions"] = waterVertexDefs;
  ShaderChunk["water_vertex_main_end"] = waterVertexMainEnd;
  ShaderChunk["water_fragment_definitions"] = waterFragmentDefs;
  ShaderChunk["water_fragment_main_begin"] = waterFragmentMainBegin;
  ShaderChunk["water_fragment_normalmap_after"] = waterFragmentNormalMapAfter;
  ShaderChunk["water_fragment_map_before"] = waterFragmentMapBefore;
}

RegisterMaterialPlugin.addPlugin(CorePlugin);
RegisterMaterialPlugin.addPlugin(ChannelColorStrengthPlugin);
RegisterMaterialPlugin.addPlugin(WaterFlowPlugin);
RegisterMaterialPlugin.addPlugin(WaterRipplingPlugin);
RegisterMaterialPlugin.addPlugin(WaterPlugin);

export interface WaterMaterialTextures {
  flowMap?: Texture;
  foamLevel0?: Texture;
  foamLevel1?: Texture;
}

export interface WaterMaterialMetadata {
  albedoStrength: number;
  foamWidth: number;
  glowIntensity: number;
  waterPluginName: string;
}

export interface MeshWaterMaterialOptions
  extends MeshStandardMaterialParameters {
  app?: unknown;
  textures?: WaterMaterialTextures;
  pluginContext?: MaterialPluginContext;
  pluginObject?: unknown;
}

const WATER_PLUGIN_TYPES = [
  CorePlugin.type,
  ChannelColorStrengthPlugin.type,
  WaterFlowPlugin.type,
  WaterRipplingPlugin.type,
  WaterPlugin.type,
];

export class MeshWaterMaterial extends MeshStandardMaterial {
  declare isMeshStandardMaterial: true;
  readonly isMeshWaterMaterial = true;

  readonly app: unknown;
  readonly textures: Required<WaterMaterialTextures>;

  readonly rampTexture: CanvasTexture;
  private readonly ctx: CanvasRenderingContext2D | null;

  readonly defaultFlowMap: Texture;
  readonly level0FoamTexture: Texture;
  readonly level1FoamTexture: Texture;

  private pluginContext: MaterialPluginContext | null = null;
  private pluginObject: unknown;
  private pluginManager?: MaterialPluginManager;

  private channelPlugin?: ChannelColorStrengthPlugin;
  private waterFlowPlugin?: WaterFlowPlugin;
  private waterRipplingPlugin?: WaterRipplingPlugin;
  private waterPlugin?: WaterPlugin;

  private _albedoStrength = 1;
  private _foamWidth = 0;
  private _glowIntensity = 1;
  private _rainStrength = 0;

  secondsSinceCreated = 0;

  readonly metadata: WaterMaterialMetadata;

  constructor(parameters: MeshWaterMaterialOptions = {}) {
    const { app, textures, pluginContext, pluginObject, ...materialParams } =
      parameters;
    super({ name: "MeshWaterMaterial", ...materialParams });

    this.name = "MeshWaterMaterial";

    this.app = app ?? null;
    this.pluginObject = pluginObject;

    this.textures = this.prepareTextures(textures);
    this.defaultFlowMap = this.textures.flowMap;
    this.level0FoamTexture = this.textures.foamLevel0;
    this.level1FoamTexture = this.textures.foamLevel1;

    const canvas = document.createElement("canvas");
    canvas.width = 32;
    canvas.height = 1;
    this.ctx = canvas.getContext("2d");
    this.rampTexture = new CanvasTexture(canvas);

    this.metadata = this.createMetadataProxy();

    this.roughness = 0;
    this.setRampColor(0x262627);

    if (pluginContext) {
      this.attachPluginContext(pluginContext, pluginObject);
    }
  }

  private prepareTextures(
    input?: WaterMaterialTextures
  ): Required<WaterMaterialTextures> {
    const loader = new TextureLoader();
    const flowMap = input?.flowMap ?? loader.load(defaultFlowMapUrl);
    const foamLevel0 = input?.foamLevel0 ?? loader.load(level0FoamTextureUrl);
    const foamLevel1 = input?.foamLevel1 ?? loader.load(level1FoamTextureUrl);

    flowMap.wrapS = flowMap.wrapT = RepeatWrapping;
    foamLevel0.wrapS = foamLevel0.wrapT = RepeatWrapping;
    foamLevel1.wrapS = foamLevel1.wrapT = RepeatWrapping;

    return {
      flowMap,
      foamLevel0,
      foamLevel1,
    };
  }

  private createMetadataProxy(): WaterMaterialMetadata {
    const target: Partial<WaterMaterialMetadata> = {};

    Object.defineProperties(target, {
      albedoStrength: {
        configurable: false,
        enumerable: true,
        get: () => this._albedoStrength,
        set: (value: number) => {
          this._albedoStrength = value;
          this.channelPlugin?.setAlbedoStrength(value);
        },
      },
      foamWidth: {
        configurable: false,
        enumerable: true,
        get: () => this._foamWidth,
        set: (value: number) => {
          this._foamWidth = value;
          if (this.waterPlugin) {
            this.waterPlugin.foamWidth = value;
          }
        },
      },
      glowIntensity: {
        configurable: false,
        enumerable: true,
        get: () => this._glowIntensity,
        set: (value: number) => {
          this._glowIntensity = value;
          this.channelPlugin?.setGlowIntensity(value);
        },
      },
      waterPluginName: {
        configurable: false,
        enumerable: true,
        value: "WaterFlow",
        writable: false,
      },
    });

    return target as WaterMaterialMetadata;
  }

  get rainStrength(): number {
    return this._rainStrength;
  }

  set rainStrength(value: number) {
    this._rainStrength = value;
    this.waterRipplingPlugin?.setRainStrength(value);
  }

  attachPluginContext(
    context: MaterialPluginContext,
    object: unknown = this.pluginObject
  ): void {
    this.pluginContext = context;
    this.pluginObject = object;

    const plugins = RegisterMaterialPlugin.register(
      this,
      WATER_PLUGIN_TYPES,
      context,
      object
    );

    this.pluginManager =
      (this.userData.pluginManager as MaterialPluginManager | undefined) ??
      undefined;

    for (const plugin of plugins) {
      if (plugin instanceof ChannelColorStrengthPlugin) {
        this.channelPlugin = plugin;
      } else if (plugin instanceof WaterFlowPlugin) {
        this.waterFlowPlugin = plugin;
      } else if (plugin instanceof WaterRipplingPlugin) {
        this.waterRipplingPlugin = plugin;
      } else if (plugin instanceof WaterPlugin) {
        this.waterPlugin = plugin;
      }
    }

    this.syncPlugins();
  }

  private syncPlugins(): void {
    if (this.channelPlugin) {
      this.channelPlugin.setAlbedoStrength(this._albedoStrength);
      this.channelPlugin.setGlowIntensity(this._glowIntensity);
    }

    if (this.waterFlowPlugin) {
      this.waterFlowPlugin.flowMap = this.defaultFlowMap;
      this.waterFlowPlugin.setUseFlowMap(true);
    }

    if (this.waterPlugin) {
      this.waterPlugin.foamWidth = this._foamWidth;
      this.waterPlugin.level0FoamTexture = this.level0FoamTexture;
      this.waterPlugin.level1FoamTexture = this.level1FoamTexture;
      this.waterPlugin.rampTexture = this.rampTexture;
    }

    if (this.waterRipplingPlugin) {
      this.waterRipplingPlugin.setRainStrength(this._rainStrength);
    }
  }

  setRampColor(color: number | Color): void {
    if (!this.ctx || !color) return;
    const resolvedColor = color instanceof Color ? color : new Color(color);
    this.ctx.clearRect(0, 0, 32, 32);
    const gradient = this.ctx.createLinearGradient(0, 0, 32, 0);
    gradient.addColorStop(0, resolvedColor.getStyle());
    this.ctx.fillStyle = gradient;
    this.ctx.fillRect(0, 0, 32, 32);
    this.rampTexture.needsUpdate = true;
    if (this.waterPlugin) {
      this.waterPlugin.rampTexture = this.rampTexture;
    }
  }

  override clone(): this {
    const ctor = this.constructor as new (
      options: MeshWaterMaterialOptions
    ) => this;
    const cloned = new ctor({
      app: this.app,
      textures: this.textures,
    });
    cloned.copy(this);
    return cloned;
  }
}

export function createMeshWaterMaterial(
  options?: MeshWaterMaterialOptions
): MeshWaterMaterial {
  return new MeshWaterMaterial(options);
}
