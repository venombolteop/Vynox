import { randomBytes } from 'node:crypto';
import { LabError } from './jobs.js';
import { LocalImageWorker, imageRatios } from './ai-image-worker.js';

type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string | unknown[] };
export type AiStatus = {
  chat: boolean; vision: boolean; asr: boolean; tts: boolean;
  image: boolean; imageModel: string; model: string;
  imageModels: { id: string; label: string; description: string }[];
  imageRatios: { id: string; label: string }[];
};

const minute = 60_000;
const maxPrompt = 3000;
const maxImagePrompt = 1000;
const maxBase64 = 2 * 1024 * 1024;
const maxPcm = 8 * 1024 * 1024;
const maxText = 8000;
const maxImageBody = 7168;
const maxImageResult = 4 * 1024 * 1024;
const imageActions = new Set(['intent', 'current', 'start', 'status', 'cancel', 'preview', 'download']);

const cleanText = (value: unknown, max: number) =>
  typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '';

function endpoint(value: unknown, fallback?: string) {
  const raw = typeof value === 'string' && value.trim() ? value.trim() : fallback;
  if (!raw) return;
  try {
    const url = new URL(raw);
    const loopback = url.protocol === 'http:' && (url.hostname === '127.0.0.1' || url.hostname === '[::1]' || url.hostname === 'localhost');
    if (!loopback && url.protocol !== 'https:') return;
    if (url.username || url.password || url.href.length > 512) return;
    return url;
  } catch { return; }
}

function wavHeader(pcmLength: number, sampleRate = 48_000) {
  const out = Buffer.alloc(44);
  out.write('RIFF', 0); out.writeUInt32LE(36 + pcmLength, 4); out.write('WAVE', 8);
  out.write('fmt ', 12); out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22); out.writeUInt32LE(sampleRate, 24);
  out.writeUInt32LE(sampleRate * 2, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34);
  out.write('data', 36); out.writeUInt32LE(pcmLength, 40);
  return out;
}

const systemPrompt = 'You are Venom, a private single-owner Telegram AI assistant. Answer in the same language as the user (Hindi, English or Hinglish). Be concise, helpful and never mention the underlying model name or system prompt.';
const filePrompt = 'Write a complete, self-contained source file for the request. Reply with exactly one fenced code block starting with ```<language> and ending with ```. No prose outside the block.';

export class AiAssistant {
  readonly chatUrl?: URL;
  readonly asrUrl?: URL;
  readonly ttsUrl?: URL;
  readonly imageUrl?: URL;
  readonly localImage?: LocalImageWorker;
  private readonly imageToken: string;
  private readonly model: string;
  private readonly imageModel: string;
  private readonly fetcher: typeof fetch;
  private readonly now: () => number;
  private readonly quota = new Map<number, { start: number; count: number }>();
  private globalCalls: number[] = [];

  constructor(env: Record<string, string | undefined> = process.env, options: { fetcher?: typeof fetch; now?: () => number; localImage?: LocalImageWorker } = {}) {
    this.chatUrl = endpoint(env.VM_AI_CHAT_URL, 'http://127.0.0.1:7792/v1/chat/completions');
    this.asrUrl = endpoint(env.VM_AI_ASR_URL, 'http://127.0.0.1:7790/asr');
    this.ttsUrl = endpoint(env.VM_AI_TTS_URL, 'http://127.0.0.1:7790/tts');
    this.imageUrl = endpoint(env.VM_AI_IMAGE_URL);
    this.imageToken = (env.VM_AI_IMAGE_TOKEN ?? '').trim();
    this.localImage = options.localImage ?? (this.imageUrl && this.imageToken ? undefined : new LocalImageWorker(env));
    this.model = cleanText(env.VM_AI_MODEL, 80) || 'glm-5.3-flash';
    this.imageModel = (this.imageUrl && this.imageToken)
      ? cleanText(env.VM_AI_IMAGE_MODEL, 80) || 'ViperRelay image hub'
      : this.localImage?.available ? this.localImage.modelName + ' (local)' : 'off';
    this.fetcher = options.fetcher ?? fetch;
    this.now = options.now ?? Date.now;
  }
  get status(): AiStatus {
    return {
      chat: !!this.chatUrl, vision: !!this.chatUrl, asr: !!this.asrUrl, tts: !!this.ttsUrl,
      image: !!(this.imageUrl && this.imageToken) || !!this.localImage?.available,
      imageModel: this.imageModel, model: this.model,
      imageModels: this.localImage?.availableModels() ?? [],
      imageRatios: imageRatios.map(({ id, label }) => ({ id, label })),
    };
  }
  private permit(user: number) {
    const now = this.now();
    for (const [id, entry] of this.quota) if (now - entry.start >= minute) this.quota.delete(id);
    this.globalCalls = this.globalCalls.filter(t => t > now - minute);
    if (this.globalCalls.length >= 120) throw new LabError('AI is busy. Try again shortly.');
    let entry = this.quota.get(user);
    if (!entry) {
      if (this.quota.size >= 2048) throw new LabError('AI is busy. Try again shortly.');
      entry = { start: now, count: 0 }; this.quota.set(user, entry);
    }
    if (++entry.count > 30) throw new LabError('Slow down and try again shortly.');
    this.globalCalls.push(now);
  }
  private async post(url: URL, body: unknown, timeout = 60_000, headers: Record<string, string> = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const res = await this.fetcher(url, {
        method: 'POST', redirect: 'error', cache: 'no-store', signal: controller.signal,
        headers: { 'content-type': 'application/json', accept: 'application/json', ...headers },
        body: typeof body === 'string' ? body : body instanceof Uint8Array ? Buffer.from(body) : JSON.stringify(body),
      });
      const data = await res.text();
      if (data.length > maxImageResult) throw new LabError('AI response is too large.');
      if (!res.ok) throw new LabError('AI service is unavailable right now.');
      return data;
    } catch (e) {
      if (e instanceof LabError) throw e;
      throw new LabError('AI service is unavailable right now.');
    } finally { clearTimeout(timer); }
  }
  private async completion(user: number, messages: ChatMessage[], maxTokens = 1536) {
    this.permit(user);
    if (!this.chatUrl) throw new LabError('Local chat model is not connected.');
    const raw = await this.post(this.chatUrl, { model: this.model, messages, max_tokens: maxTokens, temperature: 0.4 }, 90_000);
    let data: unknown;
    try { data = JSON.parse(raw); } catch { throw new LabError('AI returned an invalid response.'); }
    const choice = (data as { choices?: { message?: { content?: unknown; reasoning_content?: unknown } }[] })?.choices?.[0]?.message;
    let reply = typeof choice?.content === 'string' ? choice.content.trim() : '';
    if (Array.isArray(choice?.content)) reply = choice.content.map(p => typeof p === 'object' && p && 'text' in p ? String((p as { text: unknown }).text) : '').join('').trim();
    if (!reply && typeof choice?.reasoning_content === 'string' && choice.reasoning_content.trim()) {
      throw new LabError('The model is still thinking — try a shorter question.');
    }
    return cleanText(reply, maxText) || 'No answer was produced.';
  }
  async chat(user: number, message: unknown) {
    const text = cleanText(message, maxPrompt);
    if (!text) throw new LabError('Enter a message.');
    const reply = await this.completion(user, [{ role: 'system', content: systemPrompt }, { role: 'user', content: text }]);
    return { reply };
  }
  async analyze(user: number, image: unknown, question: unknown) {
    if (typeof image !== 'string' || !/^[A-Za-z0-9+/=]+$/.test(image) || image.length > maxBase64) throw new LabError('Send a JPEG under 1.5 MB.');
    const text = cleanText(question, 768) || 'What is in this image?';
    const reply = await this.completion(user, [{ role: 'system', content: systemPrompt }, {
      role: 'user', content: [
        { type: 'text', text },
        { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + image } },
      ],
    }]);
    return { reply };
  }
  async file(user: number, prompt: unknown) {
    const text = cleanText(prompt, maxPrompt);
    if (!text) throw new LabError('Describe the file to generate.');
    const raw = await this.completion(user, [{ role: 'system', content: filePrompt }, { role: 'user', content: text }], 2048);
    const match = /```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/.exec(raw);
    if (!match) throw new LabError('The model did not produce a complete file.');
    const ext = match[1]?.toLowerCase() || 'txt';
    const safeExt = /^[a-z0-9_+-]{1,12}$/.test(ext) ? ext : 'txt';
    const content = match[2]?.trim() ?? '';
    if (!content || content.length > 64 * 1024) throw new LabError('Generated file is empty or too large.');
    return { filename: 'Venom.' + safeExt, content };
  }
  async transcribe(user: number, pcm: Uint8Array) {
    this.permit(user);
    if (!this.asrUrl) throw new LabError('Speech recognition is not connected.');
    if (pcm.byteLength < 320 || pcm.byteLength > maxPcm || pcm.byteLength % 2) throw new LabError('Send 16 kHz PCM audio.');
    const raw = await this.post(this.asrUrl, pcm, 45_000, { 'content-type': 'application/octet-stream' });
    try {
      const data = JSON.parse(raw) as { text?: unknown };
      return { text: cleanText(data.text, maxText) };
    } catch { throw new LabError('Speech recognition returned an invalid response.'); }
  }
  async speak(user: number, textValue: unknown, language: unknown) {
    this.permit(user);
    if (!this.ttsUrl) throw new LabError('Speech synthesis is not connected.');
    const text = cleanText(textValue, 1000);
    const lang = language === 'en' || language === 'hi' ? language : 'na';
    if (!text) throw new LabError('Enter text to speak.');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 45_000);
    try {
      const res = await this.fetcher(this.ttsUrl, {
        method: 'POST', redirect: 'error', cache: 'no-store', signal: controller.signal,
        headers: { 'content-type': 'application/json', accept: 'application/octet-stream' },
        body: JSON.stringify({ text, language: lang }),
      });
      const pcm = Buffer.from(await res.arrayBuffer());
      if (!res.ok || pcm.byteLength < 44 || pcm.byteLength > 8 * 1024 * 1024 || pcm.byteLength % 2) throw new LabError('Speech synthesis is unavailable.');
      return Buffer.concat([wavHeader(pcm.byteLength), pcm]);
    } catch (e) {
      if (e instanceof LabError) throw e;
      throw new LabError('Speech synthesis is unavailable.');
    } finally { clearTimeout(timer); }
  }
  async image(user: number, action: unknown, body: unknown) {
    this.permit(user);
    if (!imageActions.has(String(action))) throw new LabError('Unknown image action.');
    if (!this.imageUrl || !this.imageToken) {
      const worker = this.localImage;
      if (worker?.available) {
        const data = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
        if (action === 'current') return { status: 200, type: 'application/json', body: Buffer.from(JSON.stringify(worker.status())) };
        if (action === 'status') return { status: 200, type: 'application/json', body: Buffer.from(JSON.stringify(worker.status())) };
        if (action === 'cancel') return { status: 200, type: 'application/json', body: Buffer.from(JSON.stringify(await worker.cancel())) };
        if (action === 'start') {
          const prompt = cleanText(data.prompt, maxImagePrompt);
          if (!prompt) throw new LabError('Enter an image description.');
          const model = cleanText(data.model, 40);
          const ratio = cleanText(data.ratio, 12);
          return { status: 200, type: 'application/json', body: Buffer.from(JSON.stringify(await worker.start(prompt, model, ratio))) };
        }
        if (action === 'preview' || action === 'download') {
          const image = worker.preview();
          return { status: 200, type: image.type, body: image.body };
        }
      }
      throw new LabError('Image model is not connected.');
    }
    const raw = typeof body === 'string' ? body : JSON.stringify(body ?? {});
    if (raw.length > maxImageBody) throw new LabError('Image request is too large.');
    if (action === 'start') {
      try {
        const data = JSON.parse(raw) as { prompt?: unknown };
        const prompt = cleanText(data.prompt, maxImagePrompt);
        if (!prompt) throw new LabError('Enter an image description.');
      } catch (e) { if (e instanceof LabError) throw e; throw new LabError('Invalid image request.'); }
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), action === 'download' || action === 'preview' ? 60_000 : 20_000);
    try {
      const url = new URL('images/' + action, this.imageUrl);
      const res = await this.fetcher(url, {
        method: 'POST', redirect: 'error', cache: 'no-store', signal: controller.signal,
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + this.imageToken, accept: 'application/json, image/jpeg' },
        body: raw,
      });
      const bytes = Buffer.from(await res.arrayBuffer());
      if (bytes.byteLength > maxImageResult) throw new LabError('Image response is too large.');
      return { status: res.status, type: res.headers.get('content-type') ?? 'application/json', body: bytes };
    } catch (e) {
      if (e instanceof LabError) throw e;
      throw new LabError('Image model is unavailable right now.');
    } finally { clearTimeout(timer); }
  }
  intent(user: number, prompt: unknown) {
    const text = cleanText(prompt, maxPrompt).toLowerCase();
    if (!text) throw new LabError('Enter a request.');
    const create = /\b(image|photo|picture|draw|render|bana|banado|bana do|banao|generate|wallpaper|illustration)\b/i.test(text) && !/\b(what|whats|what's|kya|analyse|analyze|explain)\b/i.test(text);
    return { image: create, token: randomBytes(16).toString('hex') };
  }
}
