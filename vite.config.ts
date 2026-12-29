import { defineConfig, type Plugin } from "vite";

function emitDecodersOnce(): Plugin {
  return {
    name: "emit-decoders-once",
    generateBundle(_options, bundle) {
      for (const fileName of Object.keys(bundle)) {
        if (/draco_decoder|draco_wasm_wrapper|basis_transcoder/.test(fileName)) {
          delete bundle[fileName];
        }
      }
    },
  };
}

export default defineConfig({
  base: "/",
  plugins: [emitDecodersOnce()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
  },
  preview: {
    host: "127.0.0.1",
    port: 4173,
    strictPort: true,
  },
  build: {
    target: "es2022",
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normalized = id.replaceAll("\\", "/");
          if (normalized.includes("/node_modules/three/")) return "three";
        },
      },
    },
  },
});
