import { defineConfig } from "vite";

export default defineConfig({
  // The offense definitions live in ../config, shared with the pipeline.
  server: { fs: { allow: [".."] } },
  base: "./",
});
