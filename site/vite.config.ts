import { defineConfig } from "vite";
import { docsPages } from "./tools/docs.mjs";

export default defineConfig({
  plugins: [docsPages()],
  build: { target: "es2022", chunkSizeWarningLimit: 900 },
});
