// A break date with its countdown and, from @breakdate/data, its confidence and source.
// Official dates link their source on request; tracker dates always say "Reported, check vendor".
// Owner: web-dashboard.
import { getEvent } from "@breakdate/data";
import { Countdown } from "@/components/ui/Countdown";

export function EventDate({
  date,
  eventId,
  today,
  showSource = false,
}: {
  date: string;
  eventId?: string | null;
  today: string;
  /** Show the badge and source link for official dates too (tracker dates always show them). */
  showSource?: boolean;
}) {
  const ev = eventId ? getEvent(eventId) : undefined;
  const tracker = ev?.confidence === "tracker";
  return (
    <Countdown
      date={date}
      today={today}
      confidence={ev && (tracker || showSource) ? ev.confidence : undefined}
      sourceUrl={ev && (tracker || showSource) ? ev.sources[0]?.url : undefined}
    />
  );
}
