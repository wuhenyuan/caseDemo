import * as THREE from "three";
import type {
  IRenderGraph,
  IRenderPass,
  PassBuilder,
  RenderContext,
} from "@core/render-graph/types";

export interface ThreeRenderContext extends RenderContext {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
}

class SimplePassBuilder implements PassBuilder {
  read(_attachment: any): void {}
  write(_attachment: any): void {}
}

export class SimpleRenderGraph implements IRenderGraph {
  private passes: IRenderPass[] = [];
  private builder: SimplePassBuilder = new SimplePassBuilder();

  addPass(pass: IRenderPass): void {
    if (pass.setup) pass.setup(this.builder);
    this.passes.push(pass);
  }

  compile(): void {
    // no-op for minimal impl
  }

  execute(ctx: ThreeRenderContext): void {
    for (const pass of this.passes) {
      pass.execute(ctx);
    }
  }
}
