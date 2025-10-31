import type { Material } from "three";

import { MaterialPluginBase } from "./MaterialPluginBase";
import type { MaterialPluginContext } from "./types";

export class CorePlugin extends MaterialPluginBase {
  static readonly type = "Core";

  constructor(
    context: MaterialPluginContext,
    material: Material,
    _object?: unknown
  ) {
    super(context, material, "CorePlugin", 0);
    this.isEnabled = true;
  }

  override getCustomCode(stage: "vertex" | "fragment") {
    if (stage === "fragment") {
      return null;
    }
    return null;
  }
}
