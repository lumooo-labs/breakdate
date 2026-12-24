// The weeks a wall planner shows around one break date. Pure, no clock, no dataset. Owner: web-public.
import { addDays, dayDiff, isoToUtcMs } from "./dates";

export interface PlannerDay {
  date: string;
  /** Day of the month, 1 to 31. */
  day: number;
  /** "Jan" on the first cell of the planner and on the 1st of a month. */
  month?: string;
  state: "past" | "today" | "run" | "target" | "after";
}

export interface PlannerWeeks {
  weeks: PlannerDay[][];
  /** 0 to 6 (Monday first), and the row, of the target day. */
  column: number;
  row: number;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MIN_WEEKS = 4;
const MAX_WEEKS = 5;

const weekday = (iso: string) => (new Date(isoToUtcMs(iso)).getUTCDay() + 6) % 7;
const monday = (iso: string) => addDays(iso, -weekday(iso));

/**
 * Whole weeks, Monday first, from this week to the week after the target. A target more than a few
 * weeks away keeps the last weeks before it, so the planner never grows past five rows.
 */
export function plannerWeeks(today: string, target: string): PlannerWeeks {
  const last = addDays(monday(target), 7);
  let start = monday(target < today ? target : today);
  const rows = () => (dayDiff(start, last) ?? 0) / 7 + 1;
  if (rows() > MAX_WEEKS) start = addDays(last, -7 * (MAX_WEEKS - 1));
  if (rows() < MIN_WEEKS) start = addDays(last, -7 * (MIN_WEEKS - 1));
  const count = rows();
  const weeks: PlannerDay[][] = [];
  for (let w = 0; w < count; w++) {
    weeks.push(
      Array.from({ length: 7 }, (_, d) => {
        const date = addDays(start, w * 7 + d);
        const day = Number(date.slice(8));
        const state = date === target ? "target" : date === today ? "today" : date < today ? "past" : date < target ? "run" : "after";
        const first = day === 1 || (w === 0 && d === 0);
        return { date, day, state, ...(first ? { month: MONTHS[Number(date.slice(5, 7)) - 1] } : {}) } as PlannerDay;
      }),
    );
  }
  return { weeks, column: weekday(target), row: (dayDiff(start, monday(target)) ?? 0) / 7 };
}
