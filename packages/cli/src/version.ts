// The package version is put in at build time by tsup (and by vitest for tests), from package.json.
declare const __BREAKDATE_VERSION__: string | undefined;

export const VERSION: string = typeof __BREAKDATE_VERSION__ === "string" ? __BREAKDATE_VERSION__ : "0.0.0-dev";
