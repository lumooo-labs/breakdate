"use client";
// Every date and event group of a check, one line each: title (a link to that event's findings),
// counts, confidence and source. A client component on purpose: it is still rendered on the server,
// but the page's React payload carries the compact rows from lib/checker/pages.ts (groupDays) once,
// instead of a second copy of every list element. No state, no effects, no dataset imports.
// Event titles and counts come from our own data; nothing here comes from the scanned repo.
// Owner: web-weight.
import type { GroupDay } from "@/lib/checker/pages";
import list from "@/components/public/DateList.module.css";

export interface GroupListProps {
  /** "/check/Owner/Name/findings": each line links to `${findingsHref}?event=<id>`. */
  findingsHref: string;
  days: GroupDay[];
  sources: string[];
}

export function GroupList({ findingsHref, days, sources }: GroupListProps) {
  return (
    <ol className={list.dates}>
      {days.map((day) => (
        <li key={day.date}>
          <h3 className={list.day}>
            <time dateTime={day.date}>{day.label}</time>
            {day.days && (
              <>
                {" "}
                <span className={`${list.days} ${list[day.tone ?? "info"]}`}>{day.days}</span>
              </>
            )}
          </h3>
          <ul className={list.entries}>
            {day.items.map(([id, title, counts, source, tracker]) => {
              const url = sources[source] || undefined;
              return (
                <li key={id}>
                  <a href={`${findingsHref}?event=${encodeURIComponent(id)}`}>{title}</a> <span className={list.counts}>{counts}.</span>{" "}
                  {tracker === 1 ? (
                    <>
                      <span className={list.reported}>Reported, check vendor</span>
                      {url && (
                        <>
                          {" "}
                          <a className={list.src} href={url}>
                            source
                          </a>
                        </>
                      )}
                    </>
                  ) : url ? (
                    <a className={list.src} href={url}>
                      Official source
                    </a>
                  ) : (
                    <span className={list.src}>Official</span>
                  )}
                </li>
              );
            })}
          </ul>
        </li>
      ))}
    </ol>
  );
}
