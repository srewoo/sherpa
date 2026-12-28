import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { crx } from "@crxjs/vite-plugin";
import { fileURLToPath } from "node:url";
import manifest from "./src/manifest.config.js";

export default defineConfig({
  plugins: [react(), crx({ manifest })],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
    // Otherwise Vite bundles its own copy of the 26 MB runtime beside public/ort.
    conditions: ["onnxruntime-web-use-extern-wasm", "module", "browser", "development|production"],
  },
  build: {
    target: "esnext",
    /**
     * Chrome refuses modulepreload hints across extension worlds ("cross-world
     * extension resource mismatch") and then warns again that the preload went
     * unused. The hints buy nothing for locally-bundled scripts, so dropping
     * them just removes the noise.
     */
    modulePreload: false,
    rollupOptions: {
      input: {
        sidepanel: "src/sidepanel/index.html",
        options: "src/options/index.html",
        offscreen: "src/offscreen/offscreen.html",
        help: "src/help/index.html",
        privacy: "src/privacy/index.html",
      },
    },
  },
  // transformers.js ships large wasm/model helpers; keep them external-friendly.
  optimizeDeps: { exclude: ["@huggingface/transformers"] },
});
