export interface BackendCapabilities {
  name: "three" | "babylon" | "webgl" | "webgpu";
  supportsMRT: boolean;
  supportsFloatRT: boolean;
  supportsCompute: boolean;
}
