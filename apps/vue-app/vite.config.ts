import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import path from "node:path";

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "@core": path.resolve(__dirname, "../../packages/core/src"),
      "@three-sdk": path.resolve(__dirname, "../../packages/three-sdk/src"),
      "@shaders": path.resolve(__dirname, "../../packages/shaders/src"),
    },
  },
  optimizeDeps: {
    include: [
      "three",
      "three/examples/jsm/misc/GPUComputationRenderer.js",
      "three/addons/misc/GPUComputationRenderer.js",
    ],
  },
  server: {
    port: 5173,
    open: true,
  },
});
