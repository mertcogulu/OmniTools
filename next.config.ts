import type { NextConfig } from "next";

/**
 * OmniTools is deployed as a fully static site (see docs/DECISIONS.md, D-001).
 * Every page is prerendered at build time; all file processing happens in the
 * visitor's browser. There is no application server, so nothing here may rely
 * on request-time features (headers(), cookies(), proxy, rewrites, ISR).
 */
const nextConfig: NextConfig = {
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
  poweredByHeader: false,
  experimental: {
    // One multilingual 404 for URLs outside any locale (we have two root layouts).
    globalNotFound: true,
  },
  reactStrictMode: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
