/**
 * WebGPU device/bootstrap helpers for the skeleton renderer.
 * Step 1 of the plan: obtain adapter/device + presentation format.
 */
export interface DeviceInitOptions {
  adapter?: GPUAdapter;
  device?: GPUDevice;
  preferredCanvasFormat?: GPUTextureFormat;
  requiredFeatures?: GPUFeatureName[];
}

export class DeviceContext {
  public readonly adapter: GPUAdapter;
  public readonly device: GPUDevice;
  public readonly presentationFormat: GPUTextureFormat;

  private constructor(adapter: GPUAdapter, device: GPUDevice, format: GPUTextureFormat) {
    this.adapter = adapter;
    this.device = device;
    this.presentationFormat = format;
  }

  /**
   * Create a device with sensible defaults for this renderer.
   * Falls back to navigator.gpu.getPreferredCanvasFormat for swapchain format.
   */
  static async create(options: DeviceInitOptions = {}): Promise<DeviceContext> {
    const adapter =
      options.adapter ??
      (await navigator.gpu?.requestAdapter({
        powerPreference: "high-performance",
      }));
    if (!adapter) {
      throw new Error("WebGPU adapter not available");
    }

    const requiredFeatures = options.requiredFeatures ?? [];
    const device =
      options.device ??
      (await adapter.requestDevice({
        requiredFeatures: requiredFeatures.filter((f) => adapter.features.has(f)),
      }));

    const presentationFormat =
      options.preferredCanvasFormat ?? navigator.gpu.getPreferredCanvasFormat();

    return new DeviceContext(adapter, device, presentationFormat);
  }
}
