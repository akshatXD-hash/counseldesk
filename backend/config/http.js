import { StartupError } from './startup-error.js';

export function httpConfig(env = process.env) {
  const number = (key, fallback, min, max) => {
    const value = env[key] ?? String(fallback);
    if (!/^\d+$/.test(value) || Number(value) < min || Number(value) > max) throw new StartupError('HTTP_CONFIG_INVALID', `Invalid ${key}; use an integer from ${min} to ${max}`);
    return Number(value);
  };
  const origins = (env.CORS_ORIGINS ?? '').split(',').map(value => value.trim()).filter(Boolean);
  for (const origin of origins) {
    let url;
    try { url = new URL(origin); } catch { throw new StartupError('CORS_ORIGINS_INVALID', 'Invalid CORS_ORIGINS; use exact origins without a path or trailing slash, or leave empty'); }
    if (!['http:', 'https:'].includes(url.protocol) || url.origin !== origin) throw new StartupError('CORS_ORIGINS_INVALID', 'Invalid CORS_ORIGINS; use exact origins without a path or trailing slash, or leave empty');
    if (env.NODE_ENV === 'production' && url.protocol !== 'https:') throw new StartupError('CORS_HTTPS_REQUIRED', 'Production CORS origins require HTTPS; leave CORS_ORIGINS empty if no frontend is deployed');
  }
  const internalToken = env.INTERNAL_API_TOKEN ?? '';
  if (!/^[A-Za-z0-9_-]{32,256}$/.test(internalToken) || /^(REPLACE|CHANGE)_/.test(internalToken)) throw new StartupError('INTERNAL_API_TOKEN_INVALID', 'INTERNAL_API_TOKEN must be a random base64url secret of 32–256 characters; replace placeholders');
  return {
    port: number('PORT', 10000, 1, 65535), origins, internalToken,
    trustProxyHops: number('TRUST_PROXY_HOPS', 0, 0, 5),
    accessSeconds: number('ACCESS_TOKEN_SECONDS', 900, 60, 3600),
    refreshSeconds: number('REFRESH_TOKEN_SECONDS', 604800, 3600, 2592000),
  };
}
