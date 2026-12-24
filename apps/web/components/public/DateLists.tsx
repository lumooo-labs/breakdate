"use client";
// The long date lists on /calendar and /models. A client component on purpose: it is still rendered
// on the server, but the page's React payload then carries the compact rows from date-list-data.ts
// once, instead of a second copy of every list element. No state, no effects, no dataset imports.
// Owner: web-weight.
import type { DayHead, EventDay, ModelDay } from "./date-list-data";
import styles from "./DateList.module.css";

function Day({ day, level }: { day: DayHead; level: 3 | 4 }) {
  const H = `h${level}` as const;
  return (
    <H className={styles.day}>
      <time dateTime={day.date}>{day.label}</time>
      {day.days && (
        <>
          {" "}
          <span className={`${styles.days} ${styles[day.tone ?? "info"]}`}>{day.days}</span>
        </>
      )}
    </H>
  );
}

/** Confidence and source: "Official source", or "Reported, check vendor" and "source". */
function Confidence({ url, tracker }: { url: string | undefined; tracker: boolean }) {
  if (!tracker) {
    return url ? (
      <a className={styles.src} href={url}>
        Official source
      </a>
    ) : (
      <span className={styles.src}>Official</span>
    );
  }
  return (
    <>
      <span className={styles.reported}>Reported, check vendor</span>
      {url && (
        <>
          {" "}
          <a className={styles.src} href={url}>
            source
          </a>
        </>
      )}
    </>
  );
}

/** Calendar entries by date: each title links to /calendar/[id], which has every detail. */
export function EventDayList({ days, sources, level }: { days: EventDay[]; sources: string[]; level: 3 | 4 }) {
  return (
    <ol className={styles.dates}>
      {days.map((day) => (
        <li key={day.date}>
          <Day day={day} level={level} />
          <ul className={styles.entries}>
            {day.items.map(([id, title, source, tracker]) => (
              <li key={id} id={id}>
                <a href={`/calendar/${id}`}>{title}</a> <Confidence url={sources[source] || undefined} tracker={tracker === 1} />
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ol>
  );
}

/** Model IDs by date and provider: each ID links to /models/[slug]. */
export function ModelDayList({ days, sources }: { days: ModelDay[]; sources: string[] }) {
  return (
    <ol className={styles.dates}>
      {days.map((day) => (
        <li key={day.date}>
          <Day day={day} level={3} />
          <div>
            {day.groups.map((g) => (
              <div key={`${g.provider}|${g.source ?? "o"}`} className={styles.group}>
                <p className={styles.provider}>
                  {g.provider}
                  {g.source !== undefined && (
                    <>
                      {" "}
                      <Confidence url={sources[g.source] || undefined} tracker />
                    </>
                  )}
                </p>
                <ul className={styles.ids}>
                  {g.items.map((item) => {
                    const [slug, id] = typeof item === "string" ? [item, item] : item;
                    return (
                      <li key={slug}>
                        <a href={`/models/${slug}`}>{id}</a>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        </li>
      ))}
    </ol>
  );
}
