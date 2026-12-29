/**
 * MiniMax 语音能力（TTS / STT）的薄客户端。
 *
 * 只依赖服务端环境变量：
 * - MINIMAX_API_KEY：MiniMax 开放平台 API Key（必需）
 * - MINIMAX_API_BASE：可选，默认 https://api.minimax.cn
 *
 * 对外由 /v1/audio/speech 与 /v1/audio/transcriptions 两个 OpenAI 兼容路由调用。
 */

export const MINIMAX_TTS_MODELS = [
  "speech-2.8-hd",
  "speech-2.8-turbo",
  "speech-2.6-hd",
  "speech-2.6-turbo",
  "speech-02-hd",
  "speech-02-turbo",
  "speech-01-hd",
  "speech-01-turbo",
] as const;

export const MINIMAX_ASR_UPSTREAM_MODEL = "asr-1.0";
export const DEFAULT_MINIMAX_API_BASE = "https://api.minimax.cn";
export const DEFAULT_TTS_VOICE = "male-qn-qingse";

export type SpeechKind = "tts" | "asr";
export type SpeechAudioFormat = "mp3" | "pcm" | "wav" | "flac" | "opus";
export type SpeechAsrResponseFormat = "json" | "verbose_json" | "srt" | "vtt";

const TTS_MODEL_SET = new Set<string>(MINIMAX_TTS_MODELS);

/** 把请求里的模型名规范化成 MiniMax 模型名；不是语音模型时返回 null。 */
export function canonicalSpeechModel(kind: SpeechKind, model: string): string | null {
  const trimmed = model.trim();
  const bare = trimmed.startsWith("minimax/") ? trimmed.slice("minimax/".length) : trimmed;
  if (kind === "tts") return TTS_MODEL_SET.has(bare) ? bare : null;
  if (bare === MINIMAX_ASR_UPSTREAM_MODEL || bare === "whisper-1") return MINIMAX_ASR_UPSTREAM_MODEL;
  return null;
}

/** 服务端是否已配置 MiniMax 语音能力。 */
export function speechConfigured(): boolean {
  return Boolean(process.env.MINIMAX_API_KEY?.trim());
}

export class SpeechConfigError extends Error {
  readonly code = "SPEECH_NOT_CONFIGURED";
  constructor() {
    super("服务端未配置语音能力（缺少 MINIMAX_API_KEY）");
  }
}

export class SpeechUpstreamError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

function minimaxRequestContext(): { apiKey: string; baseUrl: string } {
  const apiKey = process.env.MINIMAX_API_KEY?.trim();
  if (!apiKey) throw new SpeechConfigError();
  const baseUrl = (process.env.MINIMAX_API_BASE?.trim() || DEFAULT_MINIMAX_API_BASE).replace(/\/+$/, "");
  return { apiKey, baseUrl };
}

function timeoutSignal(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

function miniMaxErrorCode(statusCode: number | undefined): { status: number; code: string } {
  switch (statusCode) {
    case 1004:
      return { status: 502, code: "SPEECH_UPSTREAM_AUTH" };
    case 1008:
      return { status: 502, code: "SPEECH_UPSTREAM_BALANCE" };
    case 1002:
    case 1039:
      return { status: 429, code: "SPEECH_UPSTREAM_RATE_LIMITED" };
    case 2013:
      return { status: 400, code: "SPEECH_UPSTREAM_INVALID_REQUEST" };
    default:
      return { status: 502, code: "SPEECH_UPSTREAM_ERROR" };
  }
}

function httpError(status: number, message: string): SpeechUpstreamError {
  if (status === 400 || status === 422) return new SpeechUpstreamError(400, "SPEECH_UPSTREAM_INVALID_REQUEST", message);
  if (status === 401 || status === 403) return new SpeechUpstreamError(502, "SPEECH_UPSTREAM_AUTH", "MiniMax 鉴权失败，请检查服务端 MINIMAX_API_KEY");
  if (status === 402) return new SpeechUpstreamError(502, "SPEECH_UPSTREAM_BALANCE", "MiniMax 账户余额不足");
  if (status === 413) return new SpeechUpstreamError(413, "AUDIO_TOO_LARGE", "音频文件超过 MiniMax 大小限制（50 MB）");
  if (status === 429) return new SpeechUpstreamError(429, "SPEECH_UPSTREAM_RATE_LIMITED", "MiniMax 请求过于频繁，请稍后重试");
  if (status >= 500) return new SpeechUpstreamError(502, "SPEECH_UPSTREAM_UNAVAILABLE", "MiniMax 服务暂不可用，请稍后重试");
  return new SpeechUpstreamError(502, "SPEECH_UPSTREAM_ERROR", message);
}

function upstreamErrorMessage(body: unknown, fallback: string): string {
  if (body && typeof body === "object") {
    const record = body as Record<string, unknown>;
    const baseResp = record.base_resp as Record<string, unknown> | undefined;
    if (typeof baseResp?.status_msg === "string" && baseResp.status_msg) return baseResp.status_msg;
    if (typeof record.message === "string" && record.message) return record.message;
    const error = record.error as Record<string, unknown> | undefined;
    if (typeof error?.message === "string" && error.message) return error.message;
  }
  return fallback;
}

async function requestFailure(response: Response): Promise<SpeechUpstreamError> {
  const raw = await response.text().catch(() => "");
  let body: unknown = null;
  try {
    body = raw ? JSON.parse(raw) : null;
  } catch {
    body = null;
  }
  const mapped = httpError(response.status, upstreamErrorMessage(body, `MiniMax 返回 HTTP ${response.status}`));
  const baseResp = body && typeof body === "object" ? (body as Record<string, unknown>).base_resp as Record<string, unknown> | undefined : undefined;
  if (typeof baseResp?.status_code === "number" && baseResp.status_code !== 0) {
    const byCode = miniMaxErrorCode(baseResp.status_code);
    return new SpeechUpstreamError(byCode.status, byCode.code, upstreamErrorMessage(body, `MiniMax 错误 ${baseResp.status_code}`));
  }
  return mapped;
}

export interface TtsOptions {
  model: string;
  text: string;
  voice: string;
  format: SpeechAudioFormat;
  speed: number;
  volume: number;
  sampleRate: number;
}

export interface TtsResult {
  audio: Buffer;
  characters: number;
}

// 只重试 Undici 明确报告的建连超时。禁用重定向，确保没有把已发送的
// POST 当成下一跳的建连失败重放。响应超时、断流和 HTTP 错误都可能已计费。
async function fetchSpeech(url: string, init: RequestInit): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fetch(url, { ...init, redirect: "error" });
    } catch (error) {
      const cause = error instanceof Error ? error.cause : null;
      if (cause && typeof cause === "object" && "code" in cause && cause.code === "UND_ERR_CONNECT_TIMEOUT") {
        if (attempt < 3 && !init.signal?.aborted) continue;
        throw new SpeechUpstreamError(502, "SPEECH_UPSTREAM_CONNECT_TIMEOUT", "连接 MiniMax 超时，未发送本句口播");
      }
      const timedOut = error instanceof Error && error.name === "TimeoutError";
      throw new SpeechUpstreamError(502, "SPEECH_UPSTREAM_UNAVAILABLE", timedOut ? "MiniMax 合成超时" : "无法连接 MiniMax");
    }
  }
}

/** 调用 MiniMax /v1/t2a_v2，把 hex 音频解码为 Buffer。 */
export async function minimaxTextToSpeech(options: TtsOptions, signal?: AbortSignal): Promise<TtsResult> {
  const { apiKey, baseUrl } = minimaxRequestContext();
  const response = await fetchSpeech(`${baseUrl}/v1/t2a_v2`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: options.model,
      text: options.text,
      stream: false,
      voice_setting: {
        voice_id: options.voice,
        speed: options.speed,
        vol: options.volume,
      },
      audio_setting: {
        sample_rate: options.sampleRate,
        channel: 1,
        format: options.format,
      },
    }),
    signal: timeoutSignal(signal, 90_000),
  });

  if (!response.ok) throw await requestFailure(response);

  const json = (await response.json().catch(() => null)) as {
    data?: { audio?: unknown };
    base_resp?: { status_code?: number; status_msg?: string };
    extra_info?: { usage_characters?: number };
  } | null;
  const base = json?.base_resp;
  if (base && typeof base.status_code === "number" && base.status_code !== 0) {
    const mapped = miniMaxErrorCode(base.status_code);
    throw new SpeechUpstreamError(mapped.status, mapped.code, base.status_msg || `MiniMax 错误 ${base.status_code}`);
  }
  const hex = json?.data?.audio;
  if (typeof hex !== "string" || !hex) throw new SpeechUpstreamError(502, "SPEECH_UPSTREAM_EMPTY", "MiniMax 未返回音频");
  const audio = Buffer.from(hex, "hex");
  if (!audio.length) throw new SpeechUpstreamError(502, "SPEECH_UPSTREAM_EMPTY", "MiniMax 返回了空音频");
  return {
    audio,
    characters: typeof json?.extra_info?.usage_characters === "number" ? json.extra_info.usage_characters : [...options.text].length,
  };
}

export interface AsrOptions {
  audio: Blob;
  filename: string;
  model: string;
  language?: string;
  responseFormat: SpeechAsrResponseFormat;
}

export interface AsrResult {
  /** 上游返回的原始文本：json/verbose_json 是 JSON 字符串，srt/vtt 是字幕文本。 */
  raw: string;
}

/** 调用 MiniMax /v1/speech_to_text（multipart/form-data）。 */
export async function minimaxSpeechToText(options: AsrOptions, signal?: AbortSignal): Promise<AsrResult> {
  const { apiKey, baseUrl } = minimaxRequestContext();
  const form = new FormData();
  form.append("file", options.audio, options.filename);
  form.append("model", options.model);
  form.append("response_format", options.responseFormat);
  const headers: Record<string, string> = { Authorization: `Bearer ${apiKey}` };
  if (options.language?.trim()) headers.language = options.language.trim();

  const response = await fetch(`${baseUrl}/v1/speech_to_text`, {
    method: "POST",
    headers,
    body: form,
    signal: timeoutSignal(signal, 120_000),
  }).catch((error: unknown) => {
    throw new SpeechUpstreamError(502, "SPEECH_UPSTREAM_UNAVAILABLE", error instanceof Error && error.name === "TimeoutError" ? "MiniMax 识别超时" : "无法连接 MiniMax");
  });

  if (!response.ok) throw await requestFailure(response);
  const raw = await response.text();
  // MiniMax 的 ASR 错误偶尔以 HTTP 200 + base_resp 非 0 返回；只对 JSON 响应检查。
  try {
    const parsed = JSON.parse(raw) as { base_resp?: { status_code?: number; status_msg?: string } };
    const base = parsed.base_resp;
    if (base && typeof base.status_code === "number" && base.status_code !== 0) {
      const mapped = miniMaxErrorCode(base.status_code);
      throw new SpeechUpstreamError(mapped.status, mapped.code, base.status_msg || `MiniMax 错误 ${base.status_code}`);
    }
  } catch (error) {
    if (error instanceof SpeechUpstreamError) throw error;
    // 非 JSON（例如 srt/vtt 文本）原样返回。
  }
  return { raw };
}

export function speechAudioContentType(format: SpeechAudioFormat): string {
  switch (format) {
    case "mp3":
      return "audio/mpeg";
    case "wav":
      return "audio/wav";
    case "pcm":
      return "audio/pcm";
    case "flac":
      return "audio/flac";
    case "opus":
      return "audio/opus";
  }
}
