import * as THREE from "three";
import type { IEffect } from "@core/effects/IEffect";
import type { EffectRegistry, BackendName } from "@core/effects/EffectRegistry";

export class SpinEffect implements IEffect {
  readonly name = "spin";
  private scene: THREE.Scene;
  private speedX: number;
  private speedY: number;

  constructor(scene: THREE.Scene, speedX = 0.6, speedY = 0.8) {
    this.scene = scene;
    this.speedX = speedX;
    this.speedY = speedY;
  }

  setSpeed(speedX: number, speedY: number): void {
    this.speedX = speedX;
    this.speedY = speedY;
  }

  attach(): void {
    // no-op
  }

  update(deltaSeconds: number): void {
    // Rotate all meshes in the scene for demo purposes
    this.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if ((mesh as any).isMesh) {
        mesh.rotation.x += this.speedX * deltaSeconds;
        mesh.rotation.y += this.speedY * deltaSeconds;
      }
    });
  }

  detach(): void {
    // no-op
  }
}

export function registerThreeSpinEffect(
  registry: EffectRegistry,
  scene: THREE.Scene,
  speedX = 0.6,
  speedY = 0.8
): void {
  const backend: BackendName = "three";
  registry.register(
    backend,
    "spin",
    () => new SpinEffect(scene, speedX, speedY)
  );
}
