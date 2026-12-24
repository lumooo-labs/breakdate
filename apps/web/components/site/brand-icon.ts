// Breakdate tab icon: four planner days, the last one filled in red. Owner: web-scaffold.
// Served inline as a data: URL from app/(site)/layout.tsx metadata, so only Breakdate's own pages
// carry it. Nothing is placed in app/ itself: an app-level icon file would also appear on
// white-label client reports under /r. Same drawing as components/site/Logo.tsx; the colours are
// --n-0, --n-900 and --red-500 from app/globals.css.
export const BRAND_ICON_SVG = [
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">',
  '<path d="M0 0h32v32H0z" fill="#fefeff"/>',
  '<path d="M4 4h11v11H4zM4 17h11v11H4zM17 4h11v11H17z" fill="#11161f"/>',
  '<path d="M17 17h11v11H17z" fill="#de1c22"/>',
  "</svg>",
].join("");

export const BRAND_ICON_DATA_URL = `data:image/svg+xml,${encodeURIComponent(BRAND_ICON_SVG)}`;

/** Metadata icons for Breakdate-branded layouts (the public site, and the dashboard if it wants it). */
export const brandIcons = {
  icon: [{ url: BRAND_ICON_DATA_URL, type: "image/svg+xml", sizes: "any" }],
} as const;
