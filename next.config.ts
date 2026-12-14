import type { NextConfig } from "next";

const isCapacitorBuild = process.env.CAPACITOR_BUILD === "1";

const nextConfig: NextConfig = {
  ...(isCapacitorBuild
    ? {
        output: "export" as const,
        images: { unoptimized: true },
        trailingSlash: true,
        pageExtensions: ["tsx"],
      }
    : {}),
  ...(!isCapacitorBuild
    ? {
        async headers() {
          return [
            {
              source: "/api/:path*",
              headers: [
                { key: "Access-Control-Allow-Origin", value: "*" },
                { key: "Access-Control-Allow-Methods", value: "GET,POST,OPTIONS" },
                {
                  key: "Access-Control-Allow-Headers",
                  value: "Authorization, Content-Type, X-Client-Info, X-Supabase-Api-Version",
                },
                { key: "Access-Control-Max-Age", value: "86400" },
              ],
            },
            {
              source: "/sw.js",
              headers: [
                {
                  key: "Cache-Control",
                  value: "no-cache, no-store, must-revalidate",
                },
              ],
            },
          ];
        },
      }
    : {}),
};

export default nextConfig;