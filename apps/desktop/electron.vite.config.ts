import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";

export default defineConfig({
  main: {
    build: {
      externalizeDeps: {
        exclude: [
          "@picode/protocol",
          "@picode/context-engine",
          "@picode/lsp-manager",
          "@picode/agent-runtime",
        ],
      },
      rollupOptions: {
        output: {
          format: "es",
          entryFileNames: "[name].mjs",
        },
      },
    },
  },
  preload: {
    build: {
      externalizeDeps: false,
      isolatedEntries: true,
      rollupOptions: {
        output: {
          format: "cjs",
          entryFileNames: "[name].cjs",
        },
      },
    },
  },
  renderer: {
    root: resolve(__dirname, "src/renderer"),
    plugins: [react(), tailwindcss()],
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, "src/renderer/index.html"),
        },
        output: {
          manualChunks(id) {
            if (id.includes("node_modules/monaco-editor")) {
              return "vendor-monaco";
            }
            if (id.includes("node_modules/@xterm/")) {
              return "vendor-xterm";
            }
            if (
              id.includes("node_modules/react/") ||
              id.includes("node_modules/react-dom/") ||
              id.includes("node_modules/zustand/") ||
              id.includes("node_modules/lucide-react/")
            ) {
              return "vendor-ui";
            }
            return undefined;
          },
        },
      },
    },
  },
});
