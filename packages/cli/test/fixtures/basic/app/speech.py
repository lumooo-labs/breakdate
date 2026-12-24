from openai import OpenAI

client = OpenAI()
client.audio.speech.create(model="tts-1", voice="alloy", input="Hello")
