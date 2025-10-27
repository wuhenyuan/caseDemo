export interface IComputeKernel {
  name: string;
  workgroupSize?: [number, number, number];
  dispatch(x: number, y?: number, z?: number): void;
}
