import { defineConfig } from "vitest/config";

// The frontend lives in ui/; Tauri loads the dev server in debug builds and the
// built files in dist/ otherwise (see tauri.conf.json).
export default defineConfig({
  root: "ui",
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  build: { outDir: "../dist", emptyOutDir: true, target: "safari16" },
  test: { root: "." },
});
