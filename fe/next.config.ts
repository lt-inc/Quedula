import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

const nextConfig: NextConfig = {
  output: 'standalone',
  images: {
    remotePatterns: [
      { protocol: 'https', hostname: '*.tiktokcdn.com' },
      { protocol: 'https', hostname: '*.tiktokcdn-us.com' },
    ],
  },
  async headers() {
    return [
      // The editors' wasm/js carry a content hash in their URL: cache them for good.
      {
        source: '/studio-apps/:app/:file(.*\\.(?:wasm|js))',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
      // The page itself and the service worker must always be revalidated.
      {
        source: '/studio-apps/:app/:file(index\\.html|sw\\.js)',
        headers: [{ key: 'Cache-Control', value: 'no-cache' }],
      },
    ];
  },
  async rewrites() {
    return [
      {
        source: '/api/:path*',
        destination: `${process.env.BACKEND_URL || 'http://naeb-be:8000'}/:path*`,
      },
    ];
  },
};

export default withNextIntl(nextConfig);
