export type ShaderLanguage = "glsl" | "wgsl";

export interface ShaderDefineMap {
  [key: string]: string | number | boolean;
}

export interface IShaderModule {
  language: ShaderLanguage;
  source: string;
  includes?: string[];
}

export interface IMaterial {
  name: string;
  vertex: IShaderModule;
  fragment: IShaderModule;
  defines?: ShaderDefineMap;
}
