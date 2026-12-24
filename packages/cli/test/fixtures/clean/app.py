from openai import OpenAI

client = OpenAI()
r = client.chat.completions.create(
    model="gpt-6-luna",
    reasoning_effort="none",
    messages=[{"role": "user", "content": "hi"}],
)
