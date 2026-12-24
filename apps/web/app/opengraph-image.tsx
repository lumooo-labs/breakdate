// Share image for every public page (lib/public/seo.ts points og:image here). Owner: web-public.
// Built once at deploy time. It shows the date, never a day count, because a count would freeze.
// Colours are literal because the image renderer (Satori) does not read CSS variables; they match
// the tokens in app/globals.css (cool grey page, ink, break-day red).
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { events } from "@breakdate/data";
import { formatDate } from "@breakdate/core";
import { andList, headlineShutdown } from "@/lib/public/events";
import { SITE, siteUrl } from "@/lib/site";

export const alt = `${SITE.name}: ${SITE.tagline}`;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const PAPER = "#f3f5f7";
const INK = "#11161f";
const MUTED = "#525961";
const RULE = "#d7dadf";
const BREAKS = "#de1c22";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function host(): string {
  try {
    return new URL(siteUrl()).host;
  } catch {
    return "breakdate.dev";
  }
}

/** Satori reads TTF, not WOFF2, so the share image has its own copies of the two site fonts. */
const font = (file: string) => readFile(join(process.cwd(), "app/fonts", file));

export default async function OpengraphImage() {
  const [display, text] = await Promise.all([font("BricolageGrotesque-Bold.ttf"), font("InstrumentSans-Regular.ttf")]);
  const h = headlineShutdown(events);
  const m = h ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(h.date) : null;
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          background: PAPER,
          color: INK,
          padding: "64px 72px",
          fontFamily: "Instrument Sans",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 30, color: MUTED }}>
          <span style={{ color: INK, fontFamily: "Bricolage Grotesque", fontWeight: 700, fontSize: 40 }}>{SITE.name}</span>
          <span>{host()}</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 56 }}>
          <div style={{ display: "flex", flexDirection: "column", flex: 1, gap: 24 }}>
            <div style={{ fontFamily: "Bricolage Grotesque", fontSize: 84, fontWeight: 700, lineHeight: 1.05, letterSpacing: -2 }}>{SITE.tagline}</div>
            {h && (
              <div style={{ fontSize: 30, lineHeight: 1.35, color: MUTED }}>
                {`OpenAI shuts down ${andList(h.models)} on ${formatDate(h.date)}.`}
              </div>
            )}
          </div>
          {m && (
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
                width: 300,
                height: 300,
                padding: "20px 28px",
                background: BREAKS,
                color: "#ffffff",
              }}
            >
              <div style={{ display: "flex", fontFamily: "Bricolage Grotesque", fontSize: 32, fontWeight: 700 }}>{`${MONTHS[Number(m[2]) - 1] ?? ""} ${m[1]}`}</div>
              <div style={{ display: "flex", fontFamily: "Bricolage Grotesque", fontSize: 200, fontWeight: 700, lineHeight: 1, letterSpacing: -8 }}>{String(Number(m[3]))}</div>
            </div>
          )}
        </div>
        <div style={{ display: "flex", borderTop: `2px solid ${RULE}`, paddingTop: 20, fontSize: 26, color: MUTED }}>
          Find the lines that break when AI models shut down. Free and open source.
        </div>
      </div>
    ),
    {
      ...size,
      fonts: [
        { name: "Bricolage Grotesque", data: display, weight: 700, style: "normal" },
        { name: "Instrument Sans", data: text, weight: 400, style: "normal" },
      ],
    },
  );
}
