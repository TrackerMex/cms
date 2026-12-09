import { defineConfig } from "vitest/config";

// Pruebas de lógica pura (sin el plugin de Cloudflare).
export default defineConfig({ test: { include: ["tests/**/*.test.ts"] } });
