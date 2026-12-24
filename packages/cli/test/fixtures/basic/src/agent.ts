import OpenAI from "openai";

const openai = new OpenAI();

export async function summarize(input: string): Promise<string> {
  const r = await openai.responses.create({ model: "gpt-4.1-mini", input });
  return r.output_text;
}
