"use client";
// Last-resort error page when the root layout itself fails. Owner: web-scaffold.
// It replaces the whole document, so it cannot rely on globals.css.
export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", padding: "2rem", maxWidth: "40rem", margin: "0 auto", lineHeight: 1.6 }}>
        <title>Breakdate is not responding</title>
        <h1 style={{ fontSize: "1.5rem" }}>Breakdate is not responding</h1>
        <p>Something failed while loading the site. Try again in a moment.</p>
        <button type="button" onClick={() => retry()} style={{ minHeight: 44, padding: "0 1rem", font: "inherit", cursor: "pointer" }}>
          Try again
        </button>
      </body>
    </html>
  );
}
