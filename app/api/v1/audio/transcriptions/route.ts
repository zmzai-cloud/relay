import { type NextRequest, NextResponse } from "next/server";

import { consumeSpeechRateLimit, resolveSpeechCaller, speechModelAllowed } from "@/providers/speech/caller";
import {
  canonicalSpeechModel,
  minimaxSpeechToText,
  SpeechConfigError,
  SpeechUpstreamError,
  speechConfigured,
  type SpeechAsrResponseFormat,
} from "@/providers/speech/minimax";

export const dynamic = "force-dynamic";

const RESPONSE_FORMATS: ReadonlySet<string> = new Set(["json", "text", "verbose_json", "srt", "vtt"]);

function error(code: string, status: number, message: string) {
  return NextResponse.json({ error: message, code }, { status });
}

function upstreamFormatOf(format: string): SpeechAsrResponseFormat {
  return format === "text" ? "json" : (format as SpeechAsrResponseFormat);
}

export async function POST(req: NextRequest) {
  const caller = await resolveSpeechCaller(req);
  if (!caller) return error("UNAUTHENTICATED", 401, "需要有效的 API Token 或登录会话");
  if (!speechConfigured()) return error("SPEECH_NOT_CONFIGURED", 503, "服务端尚未配置 MiniMax 语音能力");

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return error("INVALID_BODY", 400, "需要 multipart/form-data 请求体");
  }

  const rawModel = form.get("model");
  const file = form.get("file");
  if (typeof rawModel !== "string" || !rawModel.trim()) return error("INVALID_BODY", 400, "缺少 model 字段");
  if (!file || typeof file === "string") return error("INVALID_BODY", 400, "缺少 file 字段");
  const model = canonicalSpeechModel("asr", rawModel);
  if (!model) return error("MODEL_NOT_FOUND", 400, "该语音识别模型不在支持列表中");
  if (!speechModelAllowed(caller, model)) return error("MODEL_NOT_ALLOWED", 403, "此 Token 不允许调用该模型");

  const rawFormat = form.get("response_format");
  const format = typeof rawFormat === "string" && rawFormat ? rawFormat : "json";
  if (!RESPONSE_FORMATS.has(format)) return error("INVALID_BODY", 400, "response_format 仅支持 json、text、verbose_json、srt、vtt");
  const rawLanguage = form.get("language");
  const language = typeof rawLanguage === "string" && rawLanguage.trim() ? rawLanguage.trim() : undefined;
  if (language && !/^[A-Za-z]{2,8}(-[A-Za-z0-9]{2,8})*$/.test(language)) return error("INVALID_BODY", 400, "language 需为 BCP-47 标签（如 zh、en）");

  if (!(await consumeSpeechRateLimit(caller))) return error("RATE_LIMITED", 429, "此调用方已达到每分钟调用上限");

  try {
    const result = await minimaxSpeechToText(
      {
        audio: file,
        filename: file.name || "audio.wav",
        model,
        language,
        responseFormat: upstreamFormatOf(format),
      },
      req.signal,
    );

    if (format === "srt") return new Response(result.raw, { status: 200, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    if (format === "vtt") return new Response(result.raw, { status: 200, headers: { "Content-Type": "text/vtt; charset=utf-8" } });

    let parsed: { text?: unknown; duration?: unknown; segments?: unknown; n_speakers?: unknown };
    try {
      parsed = JSON.parse(result.raw) as typeof parsed;
    } catch {
      return error("SPEECH_UPSTREAM_ERROR", 502, "MiniMax 返回了无法解析的识别结果");
    }
    const text = typeof parsed.text === "string" ? parsed.text : "";
    if (format === "text") return new Response(text, { status: 200, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    if (format === "verbose_json") {
      return NextResponse.json({
        task: "transcribe",
        language: language ?? "mixed",
        duration: typeof parsed.duration === "number" ? parsed.duration : 0,
        text,
        ...(Array.isArray(parsed.segments) ? { segments: parsed.segments } : {}),
        ...(typeof parsed.n_speakers === "number" ? { n_speakers: parsed.n_speakers } : {}),
      });
    }
    return NextResponse.json({ text });
  } catch (e) {
    if (e instanceof SpeechConfigError) return error(e.code, 503, e.message);
    if (e instanceof SpeechUpstreamError) return error(e.code, e.status, e.message);
    console.error("MiniMax ASR 调用失败", e);
    return error("SPEECH_UPSTREAM_ERROR", 502, "语音识别失败");
  }
}
