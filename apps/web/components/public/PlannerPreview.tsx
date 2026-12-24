// A small, labelled example of the dashboard for the landing page. Owner: web-public.
// The apps are made up and say so. The dates and the event names are real, from @breakdate/data.
import { events } from "@breakdate/data";
import { DayStrip, DayStripScale } from "@/components/ui/DayStrip";
import { addDays } from "@/lib/public/dates";
import { headlineShutdown, nextBreakDates } from "@/lib/public/events";
import styles from "./PlannerPreview.module.css";

export function PlannerPreview({ today }: { today: string }) {
  const h = headlineShutdown(events);
  const first = h && h.date >= today ? { date: h.date, title: (h.events.find((e) => e.models?.[0] === h.models[0]) ?? h.events[0]!).title } : pick(today);
  const second = pick(addDays(first?.date ?? today, 14), "google");
  const rows = [
    { app: "Booking assistant", client: "Dental clinic", at: first },
    { app: "Review summaries", client: "Hotel group", at: second },
    { app: "Order chatbot", client: "Bakery", at: undefined },
  ];
  return (
    <figure className={styles.figure}>
      <figcaption className={styles.caption}>Example dashboard. The apps are made up, the dates are real.</figcaption>
      <div className={styles.scale}>
        <DayStripScale today={today} />
      </div>
      <ul className={styles.rows}>
        {rows.map((r) => (
          <li key={r.app}>
            <p className={styles.name}>
              <strong>{r.app}</strong>
              <span>{r.client}</span>
            </p>
            <div className={styles.strip}>
              <DayStrip today={today} date={r.at?.date ?? null} empty="No break date found" />
              {r.at && <p className={styles.why}>{r.at.title}</p>}
            </div>
          </li>
        ))}
      </ul>
    </figure>
  );
}

function pick(from: string, provider?: string): { date: string; title: string } | undefined {
  const day = nextBreakDates(provider ? events.filter((e) => e.provider === provider) : events, from, 1)[0];
  return day ? { date: day.date, title: day.events[0]!.title } : undefined;
}
