// The email a freelancer sends a client before fixing their app. Owner: web-public.
// Shown on /for-freelancers with a copy button. Dates, models and the replacement come from the
// data; everything the freelancer must fill in is in {{double braces}}.
import { events } from "@breakdate/data";
import { longDate } from "./dates";
import { headlineShutdown } from "./events";

export interface ClientEmail {
  subject: string;
  body: string;
  sourceUrl?: string;
}

export function clientEmail(): ClientEmail | undefined {
  const h = headlineShutdown(events);
  if (!h) return undefined;
  const when = longDate(h.date);
  const replacement = h.replacement ?? "the model OpenAI lists as the replacement";
  const subject = `Your app uses {{model}}, which OpenAI shuts down on ${when}`;
  const body = `Hi {{client_name}},

{{app_name}} uses an OpenAI model called {{model}}. OpenAI shuts that model down on ${when}. From that day, the parts of the app that use it stop working until the code is changed.

OpenAI's notice: ${h.sourceUrl ?? "https://developers.openai.com/api/docs/deprecations"}

I have checked the code. {{lines_count}} places in {{files_count}} files need a change.

The fix is to move to ${replacement}, the model OpenAI lists as the replacement. It is more than a name change: the new model treats some settings differently, so I will change those too and test the app before anything goes live.

I can have this done and tested by {{fix_date}}, for {{fix_price}}. Reply "yes" and I will start.

This will not be the last date like this. OpenAI has already announced more model shutdowns for 2027, and other AI companies do the same. If you like, I can keep an eye on the app for {{care_price}} a month: I fix these before they break and send you a short report each month. No need to decide now.

Thanks,
{{your_name}}`;
  return { subject, body, sourceUrl: h.sourceUrl };
}
