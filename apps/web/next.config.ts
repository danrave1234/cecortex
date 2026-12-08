import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@cecortex/domain", "@cecortex/db"],
};

export default nextConfig;
