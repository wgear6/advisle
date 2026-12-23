import type { NextConfig } from "next";
import { UNH_ENABLED } from "./lib/schools";

const nextConfig: NextConfig = {
  typescript: {
    ignoreBuildErrors: true,
  },
  async redirects() {
    if (UNH_ENABLED) return [];
    // Temporary (307) so browsers don't cache it if UNH comes back
    return [{ source: "/unh/:path*", destination: "/", permanent: false }];
  },
};

export default nextConfig;