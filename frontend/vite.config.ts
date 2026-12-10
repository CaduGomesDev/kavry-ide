import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
// @ts-expect-error type error without @types/node package
import process from "node:process";
// @ts-expect-error type error without @types/node package
import { cpSync, existsSync } from "node:fs";
const host = process.env.TAURI_DEV_HOST;

/** Copies Excalidraw's fonts into public/ so diagrams work offline (the CJK font, 13 MB, is left out). */
function excalidrawFonts() {
  return {
    name: "excalidraw-fonts",
    buildStart() {
      const src = "node_modules/@excalidraw/excalidraw/dist/prod/fonts";
      if (!existsSync(src)) return;
      cpSync(src, "public/excalidraw/fonts", { recursive: true, filter: (p: string) => !p.includes("Xiaolai") });
    },
  };
}

// https://vite.dev/config/
export default defineConfig(() => ({
  plugins: [react(), excalidrawFonts()],

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `backend`
      ignored: ["**/backend/**"],
    },
  },
}));
