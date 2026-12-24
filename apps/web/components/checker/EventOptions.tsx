"use client";
// The <option>s of the "Date and event" picker on /check/owner/name/findings. A client component on
// purpose: it is still rendered on the server, but the React payload then carries one short
// [value, label] pair per option instead of a second copy of every <option>. A repo can have
// hundreds of groups. Labels are event titles from our own data. Owner: web-weight.

/** [event id, "14 Jan 2027: OpenAI shuts down gpt-4o (336)"] */
export type EventOption = [value: string, label: string];

export function EventOptions({ options }: { options: EventOption[] }) {
  return (
    <>
      {options.map(([value, label]) => (
        <option key={value} value={value}>
          {label}
        </option>
      ))}
    </>
  );
}
