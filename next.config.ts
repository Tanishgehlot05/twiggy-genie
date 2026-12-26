import type { NextConfig } from "next";

const config: NextConfig = {
  // PGlite loads a WASM file from disk, so it must not be bundled. It is only used without DATABASE_URL.
  serverExternalPackages: ["@electric-sql/pglite"],
  outputFileTracingIncludes: { "/**": ["./drizzle/**", "./data/*.json"] },
  poweredByHeader: false,
};
export default config;
