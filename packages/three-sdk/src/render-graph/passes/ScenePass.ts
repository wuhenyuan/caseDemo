import type { IRenderPass, PassBuilder } from "@core/render-graph/types";
import type { ThreeRenderContext } from "../render-graph/SimpleRenderGraph";

export class ScenePass implements IRenderPass {
  name = "ScenePass";
  setup(_builder: PassBuilder): void {}
  execute(ctx: ThreeRenderContext): void {
    ctx.renderer.render(ctx.scene, ctx.camera);
  }
}
