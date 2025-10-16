import type { IEffect } from "./IEffect";

export type BackendName = "three" | "babylon" | "webgl" | "webgpu";

export class EffectRegistry {
  private backendToNameToFactory: Map<BackendName, Map<string, () => IEffect>> =
    new Map();

  register(backend: BackendName, name: string, factory: () => IEffect): void {
    let nameToFactory = this.backendToNameToFactory.get(backend);
    if (!nameToFactory) {
      nameToFactory = new Map();
      this.backendToNameToFactory.set(backend, nameToFactory);
    }
    nameToFactory.set(name, factory);
  }

  create(backend: BackendName, name: string): IEffect | null {
    const nameToFactory = this.backendToNameToFactory.get(backend);
    if (!nameToFactory) return null;
    const factory = nameToFactory.get(name);
    return factory ? factory() : null;
  }

  list(backend: BackendName): string[] {
    const nameToFactory = this.backendToNameToFactory.get(backend);
    return nameToFactory ? Array.from(nameToFactory.keys()).sort() : [];
  }
}
