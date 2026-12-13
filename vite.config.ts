import { defineConfig } from "vite";

// Tauri v2 expects a fixed dev port and serves the built frontend from ../dist.
export default defineConfig({
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  preview: { port: 4173, strictPort: true },
  build: { target: "es2022", chunkSizeWarningLimit: 1600 },
});
