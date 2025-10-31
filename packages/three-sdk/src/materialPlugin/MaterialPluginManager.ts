import type { Material, WebGLProgramParametersWithUniforms } from "three";

import { MaterialPluginBase } from "./MaterialPluginBase";
import type {
  PluginUniformBundle,
  ShaderInjectionPoints,
  ShaderStage,
} from "./types";
import type { MaterialPluginContext } from "./types";

interface ActivePluginEntry {
  plugin: MaterialPluginBase;
  tickerId: string;
}

let pluginIndex = 0;

export class MaterialPluginManager {
  private readonly material: Material;
  private readonly context: MaterialPluginContext;

  private readonly plugins: MaterialPluginBase[] = [];
  private readonly active: ActivePluginEntry[] = [];
  private readonly pluginMap = new Map<string, MaterialPluginBase>();

  private readonly defines: Record<string, unknown> = {};
  private readonly codeInjection: {
    vertex: Record<string, boolean>;
    fragment: Record<string, boolean>;
  } = { vertex: {}, fragment: {} };

  private readonly uniformDeclarations: Record<
    string,
    { type: string; stages: ShaderStage[] }
  > = {};

  constructor(material: Material, context: MaterialPluginContext) {
    this.material = material;
    this.context = context;
    this.material.userData.pluginManager = this;
    this.bindOnBeforeCompile();
  }

  register<T extends MaterialPluginBase>(plugin: T): T {
    const ctor = plugin.constructor as typeof MaterialPluginBase;
    const type = ctor.type ?? ctor.name ?? plugin.name;
    const existing = this.pluginMap.get(type);
    if (existing) {
      return existing as T;
    }
    this.plugins.push(plugin);
    this.plugins.sort((a, b) => a.priority - b.priority);
    plugin.setManager(this);
    this.collectInjectionPoints(plugin);
    this.pluginMap.set(type, plugin);
    if (plugin.isEnabled) {
      this.activate(plugin);
    }
    return plugin;
  }

  activate(plugin: MaterialPluginBase): void {
    if (this.active.find((entry) => entry.plugin === plugin)) return;
    const tickerId = `${plugin.name}-${pluginIndex++}`;
    this.active.push({ plugin, tickerId });
    this.active.sort((a, b) => a.plugin.priority - b.plugin.priority);
    plugin.collectDefines(this.defines);
    this.context.updateTicker(tickerId, (dt) => plugin.update(dt));
    this.material.needsUpdate = true;
  }

  deactivate(plugin: MaterialPluginBase): void {
    const index = this.active.findIndex((entry) => entry.plugin === plugin);
    if (index >= 0) {
      const [entry] = this.active.splice(index, 1);
      this.context.removeTicker(entry.tickerId);
      this.material.needsUpdate = true;
    }
  }

  getPluginByType<T extends MaterialPluginBase>(type: string): T | undefined {
    return this.pluginMap.get(type) as T | undefined;
  }

  handlePluginEnabledChange(plugin: MaterialPluginBase): void {
    if (plugin.isEnabled) {
      this.activate(plugin);
    } else {
      this.deactivate(plugin);
    }
  }

  update(deltaSeconds: number): void {
    for (const entry of this.active) {
      entry.plugin.update(deltaSeconds);
    }
  }

  private bindOnBeforeCompile(): void {
    const previous = this.material.onBeforeCompile?.bind(this.material);

    this.material.onBeforeCompile = (
      parameters: WebGLProgramParametersWithUniforms
    ) => {
      previous?.(parameters, this.context.renderer as any);
      this.injectDefines(parameters);
      this.injectUniforms(parameters);
      this.ensureUniformDeclarations(parameters);
      this.injectCustomCode("vertex", parameters);
      this.injectCustomCode("fragment", parameters);
    };
  }

  private injectDefines(parameters: WebGLProgramParametersWithUniforms): void {
    const defines = (parameters.defines ??= {} as any);
    for (const plugin of this.plugins) {
      plugin.prepareDefines(defines);
    }
  }

  private injectUniforms(parameters: WebGLProgramParametersWithUniforms): void {
    for (const plugin of this.plugins) {
      const bundle = plugin.getUniforms();
      if (!bundle) continue;
      console.log(
        "[MaterialPluginManager] injectUniforms",
        plugin.constructor?.name,
        bundle.uniforms.map((u) => u.name)
      );
      this.applyUniformBundle(parameters, bundle);
    }
  }

  private applyUniformBundle(
    parameters: WebGLProgramParametersWithUniforms,
    bundle: PluginUniformBundle
  ): void {
    for (const uniform of bundle.uniforms) {
      parameters.uniforms[uniform.name] = {
        get value() {
          return uniform.value();
        },
      };
      const stages = uniform.stages ?? ["vertex", "fragment"];
      this.uniformDeclarations[uniform.name] = {
        type: this.resolveUniformType(uniform.type),
        stages,
      };
    }
  }

  private ensureUniformDeclarations(
    parameters: WebGLProgramParametersWithUniforms
  ): void {
    const vertexDecls: string[] = [];
    const fragmentDecls: string[] = [];
    for (const entry of Object.entries(this.uniformDeclarations)) {
      const [name, info] = entry;
      const declaration = `uniform ${info.type} ${name};`;
      if (info.stages.includes("vertex")) vertexDecls.push(declaration);
      if (info.stages.includes("fragment")) fragmentDecls.push(declaration);
    }
    if (vertexDecls.length > 0) {
      parameters.vertexShader = parameters.vertexShader.replace(
        "#include <common>",
        `#define ADDITIONAL_VERTEX_DECLARATIONS\n#include <common>`
      );
      parameters.vertexShader = parameters.vertexShader.replace(
        "#define ADDITIONAL_VERTEX_DECLARATIONS",
        `${vertexDecls.join("\n")}\n#define ADDITIONAL_VERTEX_DECLARATIONS`
      );
    }
    if (fragmentDecls.length > 0) {
      parameters.fragmentShader = parameters.fragmentShader.replace(
        "#include <common>",
        `#define ADDITIONAL_FRAGMENT_DECLARATIONS\n#include <common>`
      );
      parameters.fragmentShader = parameters.fragmentShader.replace(
        "#define ADDITIONAL_FRAGMENT_DECLARATIONS",
        `${fragmentDecls.join("\n")}\n#define ADDITIONAL_FRAGMENT_DECLARATIONS`
      );
    }
    console.log("[MaterialPluginManager] vertexDecls", vertexDecls);
    console.log("[MaterialPluginManager] fragmentDecls", fragmentDecls);
  }

  private resolveUniformType(type: number | string): string {
    if (typeof type === "string") return type;
    switch (type) {
      case 1:
      case 0:
        return "float";
      case 2:
        return "vec2";
      case 3:
        return "vec3";
      case 4:
        return "vec4";
      case 9:
        return "mat3";
      case 16:
        return "mat4";
      case 455:
        return "sampler2D";
      case 720:
        return "samplerCube";
      default:
        return "float";
    }
  }

  private collectInjectionPoints(plugin: MaterialPluginBase): void {
    for (const stage of ["vertex", "fragment"] as ShaderStage[]) {
      const custom = plugin.getCustomCode(stage);
      if (!custom) continue;
      for (const point of Object.keys(custom)) {
        this.codeInjection[stage][point] = true;
      }
    }
  }

  private injectCustomCode(
    stage: ShaderStage,
    parameters: WebGLProgramParametersWithUniforms
  ): void {
    // Ensure insertion markers exist in the shader before attempting to inject
    this.ensureCustomInsertionMarkers(stage, parameters);
    const points = Object.keys(this.codeInjection[stage]);
    if (points.length === 0) return;

    for (const point of points) {
      const insertionMarker = `#define ${point}`;
      let shader = parameters[`${stage}Shader`];
      const snippets: string[] = [];
      for (const plugin of this.plugins) {
        const custom = plugin.getCustomCode(stage);
        const snippet = custom?.[point];
        if (snippet) snippets.push(snippet);
      }
      // Deduplicate identical snippets to avoid redefinitions
      const unique = Array.from(new Set(snippets));
      for (const snippet of unique) {
        shader = shader.replace(
          insertionMarker,
          `\n${snippet}\n${insertionMarker}`
        );
      }
      parameters[`${stage}Shader`] = shader;
    }
  }

  /**
   * Insert well-known custom insertion markers into Three.js shaders so that
   * plugins can reliably inject code at specific locations.
   */
  private ensureCustomInsertionMarkers(
    stage: ShaderStage,
    parameters: WebGLProgramParametersWithUniforms
  ): void {
    let shader = parameters[`${stage}Shader`];

    // 1) Generic custom definitions block before main()
    if (!shader.includes("#define CUSTOM_DEFINITIONS")) {
      shader = shader.replace(
        /void\s+main\s*\(/,
        `#define CUSTOM_DEFINITIONS\nvoid main(`
      );
    }

    // 2) Custom main begin: right after main() opens
    if (!shader.includes("#define CUSTOM_MAIN_BEGIN")) {
      shader = shader.replace(
        /void\s+main\s*\(\)\s*\{/,
        `void main() {\n#define CUSTOM_MAIN_BEGIN`
      );
    }

    // 3) Custom main end: before the end of main()
    // Heuristic: inject just before the final closing brace of the shader's main
    // This keeps it late in the pipeline while remaining robust.
    if (!shader.includes("#define CUSTOM_MAIN_END")) {
      // Try to place before fog or output stages if present; otherwise before last closing brace
      const insertionPoints = [
        /#include\s+<fog_fragment>/,
        /#include\s+<dithering_fragment>/,
      ];
      let inserted = false;
      if (stage === "fragment") {
        for (const re of insertionPoints) {
          if (re.test(shader)) {
            shader = shader.replace(re, `#define CUSTOM_MAIN_END\n$&`);
            inserted = true;
            break;
          }
        }
      }
      if (!inserted) {
        shader = shader.replace(/\n}\s*$/m, `\n#define CUSTOM_MAIN_END\n}\n`);
      }
    }

    // 4) Fragment-stage specific hooks
    if (stage === "fragment") {
      // Before map_fragment
      if (!shader.includes("#define CUSTOM_FRAGMENT_MAP_BEFORE")) {
        shader = shader.replace(
          /#include\s+<map_fragment>/,
          `#define CUSTOM_FRAGMENT_MAP_BEFORE\n#include <map_fragment>`
        );
      }
      // After normal map processing
      if (!shader.includes("#define CUSTOM_FRAGMENT_NORMALMAP_AFTER")) {
        shader = shader.replace(
          /#include\s+<normal_fragment_maps>/,
          `#include <normal_fragment_maps>\n#define CUSTOM_FRAGMENT_NORMALMAP_AFTER`
        );
      }
    }

    parameters[`${stage}Shader`] = shader;
  }
}
