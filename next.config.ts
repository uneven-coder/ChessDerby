import { createHash } from 'node:crypto';
import type { NextConfig } from 'next';

const secret = process.env.ARCHIVE_KEY;
if (!secret) throw new Error('ARCHIVE_KEY is not set: run "npm run setup", or add it to the environment.');

/** Next settings: the sprite key for the browser, and caching and embedding rules for the files. */
const config: NextConfig = {
  reactStrictMode: true,
  env: { NEXT_PUBLIC_ASSET_KEY: createHash('sha256').update(`asset:${secret}`).digest('hex') },
  async headers() {
    const header = (key: string, value: string) => ({ key, value });
    return [
      { source: '/:path*', headers: [header('X-Content-Type-Options', 'nosniff'), header('Referrer-Policy', 'strict-origin-when-cross-origin')] },
      { source: '/:path((?!update$).*)', headers: [header('X-Frame-Options', 'DENY')] },
      { source: '/update', headers: [header('Content-Security-Policy', 'frame-ancestors chrome-extension:'), header('X-Robots-Tag', 'noindex')] },
      { source: '/sprites/:path*', headers: [header('Cache-Control', 'public, max-age=31536000, immutable'), header('Cross-Origin-Resource-Policy', 'same-origin'), header('X-Robots-Tag', 'noindex')] },
      { source: '/sprites/index.bin', headers: [header('Cache-Control', 'no-cache')] },
      { source: '/version.json', headers: [header('Cache-Control', 'no-cache'), header('Access-Control-Allow-Origin', '*')] }
    ];
  }
};

export default config;
