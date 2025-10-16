import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { IController } from "@core/controllers/IController";

export class OrbitControlsController implements IController {
  private camera: THREE.PerspectiveCamera;
  private canvas: HTMLCanvasElement;
  private controls: OrbitControls | null = null;

  constructor(camera: THREE.PerspectiveCamera, canvas: HTMLCanvasElement) {
    this.camera = camera;
    this.canvas = canvas;
  }

  attach(): void {
    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
  }

  update(_deltaSeconds: number): void {
    this.controls?.update();
  }

  detach(): void {
    this.controls?.dispose();
    this.controls = null;
  }
}
