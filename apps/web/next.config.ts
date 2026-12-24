import type { NextConfig } from "next";

// Breakdate web app config. Owner: web-scaffold.
// Telemetry: the npm scripts set NEXT_TELEMETRY_DISABLED=1, and so do the Dockerfile and .env.example.

const isDev = process.env.NODE_ENV === "development";

/**
 * HTTPS-only headers (HSTS and upgrade-insecure-requests) are sent only when the site is known to
 * be served over HTTPS: NEXT_PUBLIC_SITE_URL starts with https://, or it is unset on Vercel (which
 * always serves HTTPS). A self-hosted build for plain http (http://server:3000) gets neither, or
 * browsers would upgrade the CSS and JS requests to https and show a broken page.
 * Read at build time, like every NEXT_PUBLIC_ value: pass NEXT_PUBLIC_SITE_URL to the build.
 */
const siteUrlAtBuild = process.env.NEXT_PUBLIC_SITE_URL?.trim();
const httpsSite = !isDev && (siteUrlAtBuild ? /^https:\/\//i.test(siteUrlAtBuild) : process.env.VERCEL === "1");

/**
 * Content Security Policy without nonces (see the Next.js CSP guide, "Without Nonces").
 * - script-src keeps 'unsafe-inline' on purpose: Next.js inlines its hydration scripts, and the
 *   nonce alternative forces every page to render per request (no static pages, no ISR, no CDN
 *   cache), per node_modules/next/dist/docs/app/guides/content-security-policy.md. XSS defence
 *   rests on React escaping; the only dangerouslySetInnerHTML is JSON-LD with "<" escaped.
 * - img-src allows https: because client reports can show an agency logo from any https URL,
 *   and GitHub avatars come from avatars.githubusercontent.com.
 * - form-action allows GitHub and Stripe because Chrome applies form-action to the redirect
 *   that follows a form post (sign in, checkout, billing portal).
 */
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self'",
  `connect-src 'self'${isDev ? " ws: wss:" : ""}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self' https://github.com https://checkout.stripe.com https://billing.stripe.com",
  "frame-ancestors 'none'",
  ...(httpsSite ? ["upgrade-insecure-requests"] : []),
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()",
  },
  ...(httpsSite ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }] : []),
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  // Do not write AGENTS.md or upgrade notes into the repo when `next dev` runs. CLAUDE.md covers agents.
  agentRules: false,
  experimental: {
    agentUpgrade: false,
  },
  // Workspace packages. Their package exports point at dist/, which `npm run build` creates first.
  transpilePackages: ["@breakdate/core", "@breakdate/data"],
  // PGlite loads a WASM build of Postgres from its own folder; postgres-js opens sockets.
  // Both are loaded with Node's own require on the server instead of being bundled.
  serverExternalPackages: ["@electric-sql/pglite", "postgres"],
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
