import { defineConfig } from "vite";

export default defineConfig({
  // Chemins relatifs : l'app fonctionne à la racine d'un domaine comme dans un sous-dossier (GitHub Pages)
  base: "./",
  server: {
    host: "0.0.0.0",
    port: 5173,
  },
  build: {
    target: ["es2021", "chrome100", "safari15"],
  },
});
