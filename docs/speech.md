# 语音（MiniMax TTS / STT）

Relay 提供两个与 OpenAI 兼容的语音端点，上游使用 MiniMax：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `POST` | `/v1/audio/speech` | 文本转语音（MiniMax `t2a_v2`） |
| `POST` | `/v1/audio/transcriptions` | 语音转文本（MiniMax `speech_to_text`） |

## 配置

服务端环境变量（未配置 `MINIMAX_API_KEY` 时两个端点返回 `503 SPEECH_NOT_CONFIGURED`）：

| 变量 | 说明 |
| --- | --- |
| `MINIMAX_API_KEY` | MiniMax 开放平台 API Key |
| `MINIMAX_API_BASE` | 可选，默认 `https://api.minimax.cn` |

认证与 `/v1/models` 相同：`Authorization: Bearer zrk_...` 或登录会话。API Key 配置了模型白名单时，需要在 `allowedModels` 里包含语音模型名（如 `speech-2.8-hd`、`asr-1.0`）。API Key 的每分钟限速对语音端点单独计数。

> 计费：当前语音端点尚未接入钱包计费（不扣 micros、不写 Usage 计费流水），MiniMax 上游费用由服务端 `MINIMAX_API_KEY` 承担；`/v1/models` 也不列出语音模型。生产开放前请按需补计费或仅对受信 Key 开放。

## 文本转语音

```bash
curl http://localhost:3000/v1/audio/speech \
  -H "Authorization: Bearer zrk_..." \
  -H "Content-Type: application/json" \
  -d '{
    "model": "speech-2.8-hd",
    "input": "你好，需要我打开浏览器吗？",
    "voice": "male-qn-qingse",
    "response_format": "wav",
    "sample_rate": 16000
  }' --output reply.wav
```

请求字段：

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `model` | 是 | `speech-2.8-hd/turbo`、`speech-2.6-hd/turbo`、`speech-02-hd/turbo`、`speech-01-hd/turbo`（可带 `minimax/` 前缀） |
| `input` | 是 | 待合成文本，1–10000 字符 |
| `voice` | 否 | MiniMax `voice_id`，默认 `male-qn-qingse` |
| `response_format` | 否 | `mp3`（默认）、`wav`、`pcm`、`flac`、`opus` |
| `sample_rate` | 否 | `8000`/`16000`/`22050`/`24000`/`32000`（默认）/`44100` |
| `speed` | 否 | 0.5–2，默认 1 |
| `volume` | 否 | 0.01–10，默认 1 |

成功返回原始音频字节（`Content-Type` 按格式设置），响应头 `x-zmzai-characters` 为 MiniMax 计费字符数。错误返回 `{ "error": "...", "code": "..." }`。

## 语音转文本

```bash
curl http://localhost:3000/v1/audio/transcriptions \
  -H "Authorization: Bearer zrk_..." \
  -F model=asr-1.0 \
  -F language=zh \
  -F file=@voice.wav
```

请求为 `multipart/form-data`：

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `file` | 是 | 音频文件：wav / mp3 / flac / m4a(alac) / aac / opus / ogg，≤ 500 秒、≤ 50 MB；不支持裸 PCM |
| `model` | 是 | `asr-1.0`（`whisper-1` 也映射到 `asr-1.0`，可带 `minimax/` 前缀） |
| `language` | 否 | BCP-47 标签（如 `zh`、`en`）；不传为多语种混合识别 |
| `response_format` | 否 | `json`（默认）、`text`、`verbose_json`（含 `duration`、`segments`、`n_speakers`）、`srt`、`vtt` |

`json` 返回 `{ "text": "..." }`；`text` 返回纯文本；`verbose_json` 返回 `{ task, language, duration, text, segments?, n_speakers? }`。

## 错误码

| HTTP | code | 含义 |
| --- | --- | --- |
| 400 | `INVALID_BODY` / `MODEL_NOT_FOUND` / `SPEECH_UPSTREAM_INVALID_REQUEST` | 请求参数错误 |
| 401 | `UNAUTHENTICATED` | 缺少或无效的 API Token |
| 403 | `MODEL_NOT_ALLOWED` | 当前 Token 未授权该模型 |
| 413 | `AUDIO_TOO_LARGE` | 音频超过 50 MB |
| 429 | `RATE_LIMITED` / `SPEECH_UPSTREAM_RATE_LIMITED` | 限速 |
| 503 | `SPEECH_NOT_CONFIGURED` | 服务端未配置 `MINIMAX_API_KEY` |
| 502 | `SPEECH_UPSTREAM_AUTH` / `SPEECH_UPSTREAM_BALANCE` / `SPEECH_UPSTREAM_UNAVAILABLE` / `SPEECH_UPSTREAM_EMPTY` | 上游鉴权/余额/不可用/空音频 |
