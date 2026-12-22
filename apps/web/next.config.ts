import { resolve } from "node:path";
import { loadEnvConfig } from "@next/env";
import type { NextConfig } from "next";

// One .env for the whole monorepo: K:\khmer-video-agent-os\.env (apps/web/.env* still work too).
loadEnvConfig(resolve(process.cwd(), "..", ".."));

const prod = process.env.NODE_ENV === "production";
/** HSTS and upgrade-insecure-requests only when the site is really served over HTTPS (not `next start` on localhost). */
const https = (process.env.KVAOS_APP_URL ?? "").startsWith("https://");
const posthog = process.env.POSTHOG_HOST ?? (process.env.POSTHOG_KEY ? "https://us.i.posthog.com" : "");
const s3 = process.env.S3_PUBLIC_ORIGIN ?? "";
/**
 * Content Security Policy. 'unsafe-inline' scripts are needed by Next.js' inline bootstrap without nonces;
 * 'unsafe-eval' only in development (React refresh). The code editor (Monaco) loads from cdn.jsdelivr.net.
 * Media may come from object storage (signed R2/S3 links).
 */
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net${prod ? "" : " 'unsafe-eval'"}`,
  "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net",
  "img-src 'self' data: blob: https:",
  `media-src 'self' blob: data: ${s3}`.trim(),
  "font-src 'self' data: https://cdn.jsdelivr.net",
  `connect-src 'self' https://cdn.jsdelivr.net ${posthog}${prod ? "" : " ws: http://localhost:*"}`.trim(),
  "worker-src 'self' blob:",
  "frame-src 'self'",
  "frame-ancestors 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  ...(https ? ["upgrade-insecure-requests"] : []),
].join("; ");

const config: NextConfig = {
  distDir: process.env.KVAOS_NEXT_DIST_DIR || ".next",
  transpilePackages: ["@kvaos/shared", "@kvaos/adapters", "@kvaos/engine", "@kvaos/ui", "@kvaos/db", "@kvaos/worker", "@kvaos/config", "@kvaos/agent"],
  // Native/wasm or heavy Node-only packages stay outside the server bundle.
  serverExternalPackages: [
    "@electric-sql/pglite",
    "esbuild",
    "eslint",
    "typescript-eslint",
    "@remotion/bundler",
    "@remotion/renderer",
    "unpdf",
    "msedge-tts",
    "@gradio/client",
    "yaml",
    "pg",
  ],
  poweredByHeader: false,
  experimental: {
    serverActions: { bodySizeLimit: "2mb" },
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Permissions-Policy", value: "camera=(self), microphone=(self), geolocation=(), payment=(), usb=()" },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
          ...(https ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" }] : []),
        ],
      },
    ];
  },
};

export default config;
