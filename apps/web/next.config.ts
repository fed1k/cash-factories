import type { NextConfig } from 'next';

// The browser only talks to this Next.js server; /api/* is proxied to the NestJS API.
// In Docker the API is reachable as http://api:4000 (passed as a build arg, see Dockerfile).
const API = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';

const nextConfig: NextConfig = {
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${API}/api/:path*` }];
  },
};

export default nextConfig;
