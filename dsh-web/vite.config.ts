import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const target = process.env.QWENPAW_DEV_TARGET || "http://127.0.0.1:8088";

export default defineConfig({
  base: "./",
  plugins: [react()],
  build: {
    outDir: "dist",
    target: "es2020",
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules")) {
            if (id.includes("/react-dom/") || id.includes("/react/") || id.includes("/scheduler/")) {
              return "vendor-react";
            }
            if (id.includes("/marked/") || id.includes("/dompurify/")) {
              return "vendor-markdown";
            }
          }
          return undefined;
        },
      },
    },
  },
  server: {
    port: 5179,
    proxy: {
      "/api": {
        target,
        changeOrigin: true,
        ws: true,
      },
    },
  },
});
