import { DeviceContext } from "../core/device.js";
import { GBuffer, GBufferState } from "./gbuffer.js";
import { HzbBuilder } from "./hzb.js";
import { CameraUniforms, MeshData, SceneData } from "../scene/types.js";

type BufferWithCount = { buffer: GPUBuffer; count: number };

const CAMERA_FLOATS = 32; // 2 matrices (model + viewProj)
const CAMERA_BUFFER_SIZE = CAMERA_FLOATS * 4;

const visibilityVertexShader = /* wgsl */ `
struct Camera {
    model : mat4x4<f32>,
    viewProj : mat4x4<f32>,
};
@group(0) @binding(0) var<uniform> camera : Camera;

struct VSOut {
    @builtin(position) position : vec4<f32>,
};

@vertex
fn main(@location(0) position : vec3<f32>) -> VSOut {
    var out : VSOut;
    let world = camera.model * vec4(position, 1.0);
    out.position = camera.viewProj * world;
    return out;
}
`;

const visibilityFragmentShader = /* wgsl */ `
struct FSOut {
    @location(0) color : vec4<f32>,
    @location(1) meshId : u32,
    @location(2) triId : u32,
};

@fragment
fn main(@builtin(primitive_index) primId : u32) -> FSOut {
    var out : FSOut;
    // Simple debug coloring based on primitive id
    let hue = f32(primId % 64u) / 64.0;
    out.color = vec4(hue, 0.6, 1.0 - hue, 1.0);
    out.meshId = 0u;
    out.triId = primId;
    return out;
}
`;

/**
 * Minimal renderer for steps 1-3:
 * - Initializes device + swapchain.
 * - Renders all triangles into visibility buffers + depth.
 * - Builds HZB from the depth buffer.
 */
export class BasicRenderer {
  private deviceCtx!: DeviceContext;
  private canvas!: HTMLCanvasElement;
  private context!: GPUCanvasContext;

  private gbuffer!: GBuffer;
  private hzbBuilder!: HzbBuilder;
  private hzbTexture: GPUTexture | null = null;

  private visibilityPipeline!: GPURenderPipeline;
  private cameraBuffer!: GPUBuffer;
  private cameraBindGroup!: GPUBindGroup;

  private sceneBuffers: BufferWithCount | null = null;
  private indexBuffer: BufferWithCount | null = null;

  async initialize(canvas: HTMLCanvasElement): Promise<void> {
    const context = canvas.getContext("webgpu");
    if (!context) {
      throw new Error("Failed to acquire GPUCanvasContext");
    }
    this.canvas = canvas;
    this.context = context;

    this.deviceCtx = await DeviceContext.create();
    this.context.configure({
      device: this.deviceCtx.device,
      format: this.deviceCtx.presentationFormat,
      alphaMode: "opaque",
    });

    this.gbuffer = new GBuffer(this.deviceCtx.device);
    this.hzbBuilder = new HzbBuilder(this.deviceCtx.device);

    this.createPipelines();
    this.createCameraResources();
  }

  resize(width: number, height: number): void {
    this.canvas.width = width;
    this.canvas.height = height;
    this.gbuffer.ensureSize(width, height);
    this.hzbTexture = null; // force recreate with new size on next render
  }

  uploadScene(scene: SceneData): void {
    const merged = mergeMeshes(scene.meshes);
    this.sceneBuffers = uploadVertexBuffer(this.deviceCtx.device, merged.vertices);
    this.indexBuffer = uploadIndexBuffer(this.deviceCtx.device, merged.indices);
  }

  render(camera: CameraUniforms): void {
    if (!this.sceneBuffers || !this.indexBuffer) {
      // Provide a fallback triangle so the pipeline can still run.
      const fallback: SceneData = {
        meshes: [
          {
            vertices: new Float32Array([0, 0.8, 0, -0.8, -0.8, 0, 0.8, -0.8, 0]),
            indices: new Uint32Array([0, 1, 2]),
            meshId: 0,
          },
        ],
      };
      this.uploadScene(fallback);
    }

    const width = this.canvas.width;
    const height = this.canvas.height;
    const gb = this.gbuffer.ensureSize(width, height);
    if (!this.hzbTexture) {
      this.hzbTexture = this.hzbBuilder.createTarget(width, height);
    }

    this.updateCamera(camera);

    const commandEncoder = this.deviceCtx.device.createCommandEncoder({
      label: "frame-encoder",
    });

    this.drawVisibilityPass(commandEncoder, gb);

    // Build HZB from the depth written by visibility pass.
    this.hzbBuilder.build(
      commandEncoder,
      gb.depth,
      this.hzbTexture!,
      width,
      height,
    );

    this.deviceCtx.device.queue.submit([commandEncoder.finish()]);
  }

  private createPipelines(): void {
    const device = this.deviceCtx.device;
    this.visibilityPipeline = device.createRenderPipeline({
      label: "visibility+color",
      layout: "auto",
      vertex: {
        module: device.createShaderModule({ code: visibilityVertexShader }),
        buffers: [
          {
            arrayStride: 12, // 3 * float32
            attributes: [{ shaderLocation: 0, format: "float32x3", offset: 0 }],
          },
        ],
      },
      fragment: {
        module: device.createShaderModule({ code: visibilityFragmentShader }),
        targets: [
          { format: this.deviceCtx.presentationFormat }, // color
          { format: "r32uint" }, // mesh id
          { format: "r32uint" }, // triangle id
        ],
      },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil: {
        depthWriteEnabled: true,
        // 对齐参考实现：reverse-Z
        depthCompare: "greater",
        format: "depth32float",
      },
    });
  }

  private createCameraResources(): void {
    const device = this.deviceCtx.device;
    this.cameraBuffer = device.createBuffer({
      label: "camera",
      size: CAMERA_BUFFER_SIZE,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    this.cameraBindGroup = device.createBindGroup({
      layout: this.visibilityPipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: this.cameraBuffer } }],
    });
  }

  private updateCamera(camera: CameraUniforms): void {
    const data = new Float32Array(CAMERA_FLOATS);
    data.set(camera.model, 0);
    data.set(camera.viewProj, 16);
    this.deviceCtx.device.queue.writeBuffer(this.cameraBuffer, 0, data.buffer);
  }

  private drawVisibilityPass(encoder: GPUCommandEncoder, gb: GBufferState): void {
    const colorView = this.context.getCurrentTexture().createView();
    const meshView = gb.visibilityMesh.createView();
    const triView = gb.visibilityTri.createView();
    const depthView = gb.depth.createView();

    const pass = encoder.beginRenderPass({
      label: "visibility-pass",
      colorAttachments: [
        {
          view: colorView,
          clearValue: { r: 0.1, g: 0.1, b: 0.12, a: 1 },
          loadOp: "clear",
          storeOp: "store",
        },
        {
          view: meshView,
          clearValue: { r: 0, g: 0, b: 0, a: 0 },
          loadOp: "clear",
          storeOp: "store",
        },
        {
          view: triView,
          clearValue: { r: 0, g: 0, b: 0, a: 0 },
          loadOp: "clear",
          storeOp: "store",
        },
      ],
      depthStencilAttachment: {
        view: depthView,
        depthLoadOp: "clear",
        depthStoreOp: "store",
        // reverse-Z：清 0（最远）
        depthClearValue: 0.0,
      },
    });

    pass.setPipeline(this.visibilityPipeline);
    pass.setBindGroup(0, this.cameraBindGroup);
    pass.setVertexBuffer(0, this.sceneBuffers!.buffer);
    pass.setIndexBuffer(this.indexBuffer!.buffer, "uint32");
    pass.drawIndexed(this.indexBuffer!.count);
    pass.end();
  }
}

function mergeMeshes(meshes: MeshData[]): { vertices: Float32Array; indices: Uint32Array } {
  let vertexCount = 0;
  let indexCount = 0;
  for (const mesh of meshes) {
    vertexCount += mesh.vertices.length;
    indexCount += mesh.indices.length;
  }
  const vertices = new Float32Array(vertexCount);
  const indices = new Uint32Array(indexCount);

  let vCursor = 0;
  let iCursor = 0;
  let vertexOffset = 0;
  for (const mesh of meshes) {
    vertices.set(mesh.vertices, vCursor);
    vCursor += mesh.vertices.length;
    for (let i = 0; i < mesh.indices.length; i++) {
      indices[iCursor++] = mesh.indices[i] + vertexOffset / 3;
    }
    vertexOffset += mesh.vertices.length;
  }
  return { vertices, indices };
}

function uploadVertexBuffer(device: GPUDevice, data: Float32Array): BufferWithCount {
  const buffer = device.createBuffer({
    label: "scene/vertices",
    size: data.byteLength,
    usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    mappedAtCreation: true,
  });
  new Float32Array(buffer.getMappedRange()).set(data);
  buffer.unmap();
  return { buffer, count: data.length / 3 };
}

function uploadIndexBuffer(device: GPUDevice, data: Uint32Array): BufferWithCount {
  const buffer = device.createBuffer({
    label: "scene/indices",
    size: data.byteLength,
    usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
    mappedAtCreation: true,
  });
  new Uint32Array(buffer.getMappedRange()).set(data);
  buffer.unmap();
  return { buffer, count: data.length };
}
