import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  canonicalSpeechModel,
  minimaxSpeechToText,
  minimaxTextToSpeech,
  SpeechConfigError,
  SpeechUpstreamError,
} from "@/providers/speech/minimax";

const originalKey = process.env.MINIMAX_API_KEY;
const originalBase = process.env.MINIMAX_API_BASE;

describe("MiniMax 语音接入", () => {
  beforeEach(() => {
    process.env.MINIMAX_API_KEY = "sk-test";
    process.env.MINIMAX_API_BASE = "https://api.minimax.cn/";
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    if (originalKey === undefined) delete process.env.MINIMAX_API_KEY;
    else process.env.MINIMAX_API_KEY = originalKey;
    if (originalBase === undefined) delete process.env.MINIMAX_API_BASE;
    else process.env.MINIMAX_API_BASE = originalBase;
  });

  it("规范化 TTS / ASR 模型名并接受 minimax/ 前缀", () => {
    expect(canonicalSpeechModel("tts", "speech-2.8-hd")).toBe("speech-2.8-hd");
    expect(canonicalSpeechModel("tts", "minimax/speech-02-turbo")).toBe("speech-02-turbo");
    expect(canonicalSpeechModel("tts", "tts-1")).toBeNull();
    expect(canonicalSpeechModel("asr", "asr-1.0")).toBe("asr-1.0");
    expect(canonicalSpeechModel("asr", "minimax/asr-1.0")).toBe("asr-1.0");
    expect(canonicalSpeechModel("asr", "whisper-1")).toBe("asr-1.0");
    expect(canonicalSpeechModel("asr", "gpt-4o-transcribe")).toBeNull();
  });

  it("把 TTS 请求映射到 MiniMax /v1/t2a_v2 并解码 hex 音频", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      data: { audio: "494433" },
      base_resp: { status_code: 0, status_msg: "success" },
      extra_info: { usage_characters: 5 },
    }), { status: 200, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await minimaxTextToSpeech({
      model: "speech-2.8-hd",
      text: "你好世界呀",
      voice: "female-shaonv",
      format: "wav",
      speed: 1.2,
      volume: 0.8,
      sampleRate: 16000,
    });

    expect(result.audio).toEqual(Buffer.from("494433", "hex"));
    expect(result.characters).toBe(5);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.minimax.cn/v1/t2a_v2");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer sk-test");
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body).toMatchObject({
      model: "speech-2.8-hd",
      text: "你好世界呀",
      stream: false,
      voice_setting: { voice_id: "female-shaonv", speed: 1.2, vol: 0.8 },
      audio_setting: { sample_rate: 16000, channel: 1, format: "wav" },
    });
  });

  const tts = {
    model: "speech-2.8-hd", text: "模拟", voice: "male-qn-qingse", format: "wav", speed: 1, volume: 1, sampleRate: 32000,
  } as const;
  const connectTimeout = () => new TypeError("fetch failed", { cause: { code: "UND_ERR_CONNECT_TIMEOUT" } });

  it("只有在建连超时且未发出口播时重新连接，共用超时预算，不跟随重定向", async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockRejectedValueOnce(connectTimeout())
      .mockResolvedValueOnce(Response.json({ data: { audio: "494433" } }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(minimaxTextToSpeech(tts)).resolves.toMatchObject({ audio: Buffer.from("494433", "hex") });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const first = fetchMock.mock.calls[0][1]!;
    expect(first.redirect).toBe("error");
    expect(first.signal).toBeTruthy();
    expect(fetchMock.mock.calls[1][1]?.signal).toBe(first.signal);
    expect(fetchMock.mock.calls[1][1]?.body).toBe(first.body);
  });

  it("连续建连失败最多尝试三次，调用方取消立即停止", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockRejectedValue(connectTimeout());
    vi.stubGlobal("fetch", fetchMock);
    await expect(minimaxTextToSpeech(tts)).rejects.toMatchObject({ code: "SPEECH_UPSTREAM_CONNECT_TIMEOUT" });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const controller = new AbortController();
    fetchMock.mockClear().mockImplementationOnce(async () => {
      controller.abort();
      throw connectTimeout();
    });
    await expect(minimaxTextToSpeech(tts, controller.signal)).rejects.toBeInstanceOf(SpeechUpstreamError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("已发送或计费情况不明时不自动重试", async () => {
    for (const error of [
      new TypeError("fetch failed", { cause: { code: "UND_ERR_HEADERS_TIMEOUT" } }),
      new TypeError("fetch failed", { cause: { code: "ECONNRESET" } }),
      new DOMException("timeout", "TimeoutError"),
      new Response(null, { status: 503 }),
      Response.json({ base_resp: { status_code: 1008 } }),
    ]) {
      const fetchMock = vi.fn<typeof fetch>(async () => {
        if (error instanceof Response) return error;
        throw error;
      });
      vi.stubGlobal("fetch", fetchMock);
      await expect(minimaxTextToSpeech(tts)).rejects.toBeInstanceOf(SpeechUpstreamError);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  });

  it("把 MiniMax 业务错误码映射为 SpeechUpstreamError", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      base_resp: { status_code: 1004, status_msg: "invalid api key" },
    }), { status: 200 })));
    const auth = await minimaxTextToSpeech({
      model: "speech-2.8-hd", text: "hi", voice: "male-qn-qingse", format: "mp3", speed: 1, volume: 1, sampleRate: 32000,
    }).catch((error: unknown) => error);
    expect(auth).toBeInstanceOf(SpeechUpstreamError);
    expect(auth).toMatchObject({ status: 502, code: "SPEECH_UPSTREAM_AUTH" });

    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      base_resp: { status_code: 1002, status_msg: "rate limit" },
    }), { status: 200 })));
    const limited = await minimaxTextToSpeech({
      model: "speech-2.8-hd", text: "hi", voice: "male-qn-qingse", format: "mp3", speed: 1, volume: 1, sampleRate: 32000,
    }).catch((error: unknown) => error);
    expect(limited).toMatchObject({ status: 429, code: "SPEECH_UPSTREAM_RATE_LIMITED" });
  });

  it("把 STT 请求作为 multipart 发给 MiniMax 并转交 language 头", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      text: "你好，今天是几号？", duration: 1.25, trace_id: "t",
    }), { status: 200, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await minimaxSpeechToText({
      audio: new Blob([new Uint8Array([1, 2, 3, 4])], { type: "audio/wav" }),
      filename: "voice.wav",
      model: "asr-1.0",
      language: "zh",
      responseFormat: "json",
    });

    expect(result.raw).toContain("今天是几号");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.minimax.cn/v1/speech_to_text");
    expect((init.headers as Record<string, string>)).toMatchObject({ Authorization: "Bearer sk-test", language: "zh" });
    expect(init.body).toBeInstanceOf(FormData);
    const form = init.body as FormData;
    expect(form.get("model")).toBe("asr-1.0");
    expect(form.get("response_format")).toBe("json");
    expect(form.get("file")).toBeInstanceOf(File);
    expect((form.get("file") as File).name).toBe("voice.wav");
  });

  it("映射上游 HTTP 错误并区分文件过大", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ base_resp: { status_code: 0, status_msg: "" } }), { status: 413 })));
    const tooLarge = await minimaxSpeechToText({
      audio: new Blob([new Uint8Array([1])]), filename: "a.wav", model: "asr-1.0", responseFormat: "json",
    }).catch((error: unknown) => error);
    expect(tooLarge).toMatchObject({ status: 413, code: "AUDIO_TOO_LARGE" });
  });

  it("缺少 MINIMAX_API_KEY 时拒绝调用", async () => {
    delete process.env.MINIMAX_API_KEY;
    await expect(minimaxSpeechToText({
      audio: new Blob([new Uint8Array([1])]), filename: "a.wav", model: "asr-1.0", responseFormat: "json",
    })).rejects.toBeInstanceOf(SpeechConfigError);
  });
});
