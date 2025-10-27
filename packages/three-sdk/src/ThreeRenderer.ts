import * as THREE from "three";
import type { IRenderer } from "@core/interfaces/IRenderer";
import type { IEffect } from "@core/effects/IEffect";
import type { IController } from "@core/controllers/IController";
import { SimpleRenderGraph } from "./render-graph/SimpleRenderGraph";

export class ThreeRenderer implements IRenderer {
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private animationHandle: number | null = null;
  private effects: IEffect[] = [];
  private clock: THREE.Clock;
  private cube: THREE.Mesh;
  private controller: IController | null = null;
  private renderGraph: SimpleRenderGraph | null = null;

  constructor() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x202124);

    this.camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1000);
    this.camera.position.set(2, 2, 3);
    this.camera.lookAt(0, 0, 0);

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

    const geometry = new THREE.BoxGeometry(1, 1, 1);
    const material = new THREE.MeshStandardMaterial({ color: 0x4caf50 });
    this.cube = new THREE.Mesh(geometry, material);
    this.scene.add(this.cube);

    const light = new THREE.DirectionalLight(0xffffff, 1);
    light.position.set(3, 3, 3);
    this.scene.add(light);

    const ambient = new THREE.AmbientLight(0xffffff, 0.25);
    this.scene.add(ambient);

    this.clock = new THREE.Clock();
    const animate = () => {
      const delta = this.clock.getDelta();
      for (const effect of this.effects) {
        effect.update(delta);
      }
      if (this.controller) {
        this.controller.update(delta);
      }
      if (this.renderGraph) {
        this.renderGraph.execute({
          renderer: this.renderer,
          scene: this.scene,
          camera: this.camera,
          deltaSeconds: delta,
        } as any);
      } else {
        this.renderer.render(this.scene, this.camera);
      }
      this.animationHandle = window.requestAnimationFrame(animate);
    };
    this.animationHandle = window.requestAnimationFrame(animate);
  }

  mount(container: HTMLElement): void {
    container.appendChild(this.renderer.domElement);
    const { clientWidth, clientHeight } = container;
    this.resize(clientWidth, clientHeight);
  }

  resize(width: number, height: number): void {
    this.camera.aspect = Math.max(width, 1) / Math.max(height, 1);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(Math.max(width, 1), Math.max(height, 1), false);
  }

  start(): void {
    if (this.animationHandle == null) {
      const animate = () => {
        this.renderer.render(this.scene, this.camera);
        this.animationHandle = window.requestAnimationFrame(animate);
      };
      this.animationHandle = window.requestAnimationFrame(animate);
    }
  }

  stop(): void {
    if (this.animationHandle != null) {
      window.cancelAnimationFrame(this.animationHandle);
      this.animationHandle = null;
    }
  }

  dispose(): void {
    this.stop();
    this.renderer.dispose();
  }

  addEffect(effect: IEffect): void {
    this.effects.push(effect);
    effect.attach();
  }

  removeEffectByName(name: string): void {
    const idx = this.effects.findIndex((e) => e.name === name);
    if (idx >= 0) {
      this.effects[idx].detach();
      this.effects.splice(idx, 1);
    }
  }

  clearEffects(): void {
    for (const e of this.effects) e.detach();
    this.effects = [];
  }

  getScene(): THREE.Scene {
    return this.scene;
  }
  getCamera(): THREE.PerspectiveCamera {
    return this.camera;
  }
  getCanvas(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  getWebGLRenderer(): THREE.WebGLRenderer {
    return this.renderer;
  }

  setController(controller: IController | null): void {
    if (this.controller) this.controller.detach();
    this.controller = controller;
    if (this.controller) this.controller.attach();
  }

  setRenderGraph(graph: SimpleRenderGraph | null): void {
    this.renderGraph = graph;
  }
}
