// Server rendering for page tests that stream. Owner: web-polish.
// renderToStaticMarkup cannot wait: inside a Suspense boundary it prints the fallback. A page that
// streams (a fresh repo check) needs one of these instead.
import type { ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import { prerender } from "react-dom/static";

async function readAll(stream: ReadableStream<Uint8Array>): Promise<string> {
  const decoder = new TextDecoder();
  let out = "";
  for await (const chunk of stream) out += decoder.decode(chunk, { stream: true });
  return out + decoder.decode();
}

/** React's comment markers (text separators, Suspense edges). Removed so text matches like static markup. */
export const stripComments = (html: string) => html.replace(/<!--[\s\S]*?-->/g, "");

/** The finished page once every Suspense boundary has resolved, as plain markup without comments. */
export async function renderDone(el: ReactNode): Promise<string> {
  const { prelude } = await prerender(el);
  return stripComments(await readAll(prelude));
}

/**
 * Every byte of the HTML stream in order, as a browser receives it: the shell (with the fallback of
 * any boundary that is still waiting) first, then the finished parts and React's swap scripts.
 * The element sits inside a <main>, like a page inside its layout.
 */
export async function renderStreamed(el: ReactNode): Promise<string> {
  return readAll(await renderToReadableStream(<main>{el}</main>));
}
