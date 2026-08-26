import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const r = (p: string): string => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  build: {
    target: "chrome116",
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      input: {
        sw: r("./src/sw.ts"),
        content: r("./src/content/index.ts"),
        popup: r("./popup.html"),
      },
      output: {
        entryFileNames: "[name].js",
        chunkFileNames: "chunks/[name].js",
        assetFileNames: "assets/[name][extname]",
      },
    },
  },
});
