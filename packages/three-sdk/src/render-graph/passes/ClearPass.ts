import * as THREE from "three";
import type { IRenderPass, PassBuilder } from "@core/render-graph/types";
import type { ThreeRenderContext } from "../render-graph/SimpleRenderGraph";

export class ClearPass implements IRenderPass {
  name = "ClearPass";
  private color: THREE.ColorRepresentation;

  constructor(color: THREE.ColorRepresentation = 0x202124) {
    this.color = color;
  }

  setup(_builder: PassBuilder): void {}

  execute(ctx: ThreeRenderContext): void {
    ctx.renderer.setClearColor(new THREE.Color(this.color));
    ctx.renderer.clear(true, true, true);
  }
}
