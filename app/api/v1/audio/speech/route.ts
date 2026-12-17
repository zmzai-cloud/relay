import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { consumeSpeechRateLimit, resolveSpeechCaller, speechModelAllowed } from "@/providers/speech/caller";
import {
  canonicalSpeechModel,
  DEFAULT_TTS_VOICE,
  minimaxTextToSpeech,
  SpeechConfigError,
  SpeechUpstreamError,
  speechAudioContentType,
  speechConfigured,
  type SpeechAudioFormat,
} from "@/providers/speech/minimax";

export const dynamic = "force-dynamic";

// OpenAI /v1/audio/speech 兼容子集 + 常见采样率参数。
// MiniMax 可选采样率：8000/16000/22050/24000/32000/44100。
const speechSchema = z.object({
  model: z.string().min(1),
  input: z.string().min(1).max(10_000),
  voice: z.string().min(1).max(128).optional(),
  response_format: z.enum(["mp3", "pcm", "wav", "flac", "opus"]).optional(),
  speed: z.number().min(0.5).max(2).optional(),
  volume: z.number().min(0.01).max(10).optional(),
  sample_rate: z
    .union([z.literal(8000), z.literal(16000), z.literal(22050), z.literal(24000), z.literal(32000), z.literal(44100)])
    .optional(),
});

function error(code: string, status: number, message: string) {
  return NextResponse.json({ error: message, code }, { status });
}

export async function POST(req: NextRequest) {
  const caller = await resolveSpeechCaller(req);
  if (!caller) return error("UNAUTHENTICATED", 401, "需要有效的 API Token 或登录会话");
  if (!speechConfigured()) return error("SPEECH_NOT_CONFIGURED", 503, "服务端尚未配置 MiniMax 语音能力");

  const body = await req.json().catch(() => null);
  const parsed = speechSchema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return error("INVALID_BODY", 400, `请求体格式不正确：${issue ? `${issue.path.join(".")} ${issue.message}` : "未知字段"}`);
  }

  const model = canonicalSpeechModel("tts", parsed.data.model);
  if (!model) return error("MODEL_NOT_FOUND", 400, "该语音合成模型不在支持列表中");
  if (!speechModelAllowed(caller, model)) return error("MODEL_NOT_ALLOWED", 403, "此 Token 不允许调用该模型");
  if (!(await consumeSpeechRateLimit(caller))) return error("RATE_LIMITED", 429, "此调用方已达到每分钟调用上限");

  const format: SpeechAudioFormat = parsed.data.response_format ?? "mp3";
  try {
    const result = await minimaxTextToSpeech(
      {
        model,
        text: parsed.data.input,
        voice: parsed.data.voice ?? DEFAULT_TTS_VOICE,
        format,
        speed: parsed.data.speed ?? 1,
        volume: parsed.data.volume ?? 1,
        sampleRate: parsed.data.sample_rate ?? 32000,
      },
      req.signal,
    );
    return new Response(new Uint8Array(result.audio), {
      status: 200,
      headers: {
        "Content-Type": speechAudioContentType(format),
        "Content-Length": String(result.audio.length),
        "Cache-Control": "no-store",
        "x-zmzai-characters": String(result.characters),
      },
    });
  } catch (e) {
    if (e instanceof SpeechConfigError) return error(e.code, 503, e.message);
    if (e instanceof SpeechUpstreamError) return error(e.code, e.status, e.message);
    console.error("MiniMax TTS 调用失败", e);
    return error("SPEECH_UPSTREAM_ERROR", 502, "语音合成失败");
  }
}
