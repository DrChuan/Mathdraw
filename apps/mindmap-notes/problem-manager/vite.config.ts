import { defineConfig, searchForWorkspaceRoot } from "vite";
import { fileURLToPath } from "node:url";

export default defineConfig({
  server: {
    fs: {
      allow: [
        searchForWorkspaceRoot(import.meta.dirname),
        fileURLToPath(new URL("../src/toolboxTheme.ts", import.meta.url)),
        fileURLToPath(new URL("../src/toolboxTheme.css", import.meta.url)),
      ],
    },
  },
});
