import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  // Set VITE_BASE=/sealed-tiles/ when publishing to GitHub Pages (see .github/workflows/pages.yml).
  base: process.env.VITE_BASE ?? "/",
  plugins: [react()],
  resolve: {
    // @fhevm/mock-utils imports KmsEIP712 & TKMSPkeKeypair from the Node entrypoint;
    // redirect to the browser web build so no Node fs/path/util modules enter the bundle.
    alias: {
      "@zama-fhe/relayer-sdk/node": "@zama-fhe/relayer-sdk/web",
    },
  },
  optimizeDeps: {
    // Keep the relayer SDK out of esbuild pre-bundling so its relative WASM URLs resolve intact.
    exclude: ["@zama-fhe/relayer-sdk", "@fhevm/mock-utils"],
  },
  assetsInclude: ["**/*.wasm"],
  build: {
    target: "es2022",
  },
  worker: {
    format: "es",
  },
});
