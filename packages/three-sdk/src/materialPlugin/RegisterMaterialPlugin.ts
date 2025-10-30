import type { Material } from "three";

import { MaterialPluginManager } from "./MaterialPluginManager";
import type {
  MaterialPluginBase,
  MaterialPluginConstructor,
} from "./MaterialPluginBase";
import type { MaterialPluginContext } from "./types";

export class RegisterMaterialPlugin {
  private static plugins: Record<string, MaterialPluginConstructor> = {};

  static addPlugin(pluginCtor: MaterialPluginConstructor): void {
    this.plugins[pluginCtor.type] = pluginCtor;
  }

  private static ensureManager(
    material: Material,
    context: MaterialPluginContext
  ): MaterialPluginManager {
    if (!material.userData.pluginManager) {
      material.userData.pluginManager = new MaterialPluginManager(
        material,
        context
      );
    }
    return material.userData.pluginManager as MaterialPluginManager;
  }

  static register(
    material: Material,
    pluginTypes: string | string[],
    context: MaterialPluginContext,
    object?: unknown
  ): MaterialPluginBase[] {
    const types = Array.isArray(pluginTypes) ? pluginTypes : [pluginTypes];
    const manager = this.ensureManager(material, context);

    const instances: MaterialPluginBase[] = [];
    for (const type of types) {
      const ctor = this.plugins[type];
      if (!ctor) continue;
      const plugin = new ctor(context, material, object);
      const registered = manager.register(plugin);
      registered.isEnabled = true;
      instances.push(registered);
    }

    return instances;
  }
}
