from openai import OpenAI

client = OpenAI()


def answer(question: str) -> str:
    r = client.chat.completions.create(
        model="gpt-4o",
        messages=[{"role": "user", "content": question}],
        temperature=0.2,
    )
    return r.choices[0].message.content
