// Transcribes an audio or video buffer via OpenAI Whisper. Whisper accepts
// mp3/mp4/mpeg/mpga/m4a/wav/webm directly — for TikTok/Instagram this means
// we can hand it the downloaded mp4 as-is, no ffmpeg/audio-extraction needed.
export async function transcribeMediaBuffer(
  openaiKey: string,
  buffer: Buffer,
  filename: string,
): Promise<string> {
  const { default: OpenAI, toFile } = await import("openai");
  const client = new OpenAI({ apiKey: openaiKey });
  const file = await toFile(buffer, filename);
  const res = await client.audio.transcriptions.create({ file, model: "whisper-1" });
  return res.text;
}
