// LLM provider abstraction. Runs in the Electron main process (where API keys
// live) and, as a fallback for the browser build, in the renderer.
//
//  - ollama:    local models via the Ollama HTTP API (NDJSON streaming)
//  - openai:    any OpenAI-compatible server (llama.cpp server, LM Studio,
//               vLLM, OpenRouter, OpenAI) via /v1/chat/completions (SSE)
//  - anthropic: Claude via the official Anthropic SDK


export type ProviderKind = 'ollama' | 'openai' | 'anthropic';

export interface ProviderConfig {
  kind: ProviderKind;
  baseUrl: string;
  model: string;
  apiKey?: string;
}

/** Sampling/runtime parameters from the agent profile. */
export interface ModelParams {
  temperature: number;
  num_ctx: number;
  think: boolean;
}

export const DEFAULT_MODEL_PARAMS: ModelParams = { temperature: 0.4, num_ctx: 16384, think: false };

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface ModelInfo {
  id: string;
  sizeBytes?: number;
  family?: string;
  parameterSize?: string;
}

export const PROVIDER_DEFAULTS: Record<ProviderKind, { baseUrl: string; model: string; label: string; local: boolean }> = {
  ollama: { baseUrl: 'http://127.0.0.1:11434', model: 'qwen3.5:9b', label: 'Ollama (lokal)', local: true },
  openai: { baseUrl: 'http://127.0.0.1:8080/v1', model: 'local-model', label: 'OpenAI-kompatibel (llama.cpp, LM Studio, …)', local: true },
  anthropic: { baseUrl: 'https://api.anthropic.com', model: 'claude-opus-5-5', label: 'Anthropic Claude (Cloud)', local: false },
};

const trimSlash = (s: string) => s.replace(/\/+$/, '');

async function* readLines(res: Response, signal?: AbortSignal): AsyncGenerator<string> {
  if (!res.body) throw new Error('Leere Antwort vom Server');
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  try {
    while (true) {
      if (signal?.aborted) return;
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line) yield line;
      }
    }
    if (buf.trim()) yield buf.trim();
  } finally {
    reader.releaseLock();
  }
}

async function httpError(res: Response, what: string): Promise<Error> {
  let body = '';
  try {
    body = (await res.text()).slice(0, 300);
  } catch {
    /* ignore */
  }
  return new Error(`${what}: HTTP ${res.status}${body ? ` – ${body}` : ''}`);
}

/** Streams the assistant's text for a conversation. */
export async function* streamChat(cfg: ProviderConfig, system: string, messages: ChatMessage[], signal?: AbortSignal, params: ModelParams = DEFAULT_MODEL_PARAMS): AsyncGenerator<string> {
  if (cfg.kind === 'ollama') {
    let res: Response;
    try {
      res = await fetch(`${trimSlash(cfg.baseUrl)}/api/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: cfg.model, stream: true, messages: [{ role: 'system', content: system }, ...messages], ...ollamaOptions(cfg.model, params) }),
        signal,
      });
    } catch (e: any) {
      throw new Error(`Ollama ist unter ${cfg.baseUrl} nicht erreichbar. Läuft "ollama serve"? (${e?.message ?? e})`);
    }
    if (!res.ok) throw await httpError(res, 'Ollama');
    for await (const line of readLines(res, signal)) {
      const j = JSON.parse(line);
      if (j.error) throw new Error(`Ollama: ${j.error}`);
      if (j.message?.content) yield j.message.content as string;
      if (j.done) return;
    }
    return;
  }

  if (cfg.kind === 'openai') {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (cfg.apiKey) headers.authorization = `Bearer ${cfg.apiKey}`;
    let res: Response;
    try {
      res = await fetch(`${trimSlash(cfg.baseUrl)}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ model: cfg.model, stream: true, temperature: params.temperature, messages: [{ role: 'system', content: system }, ...messages] }),
        signal,
      });
    } catch (e: any) {
      throw new Error(`Server unter ${cfg.baseUrl} nicht erreichbar (${e?.message ?? e})`);
    }
    if (!res.ok) throw await httpError(res, 'OpenAI-kompatibler Server');
    for await (const line of readLines(res, signal)) {
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') return;
      const j = JSON.parse(data);
      const t = j.choices?.[0]?.delta?.content;
      if (t) yield t as string;
    }
    return;
  }

  // Anthropic (official SDK). The profile temperature is not sent: current
  // Claude models reject non-default sampling parameters. Server-side fallbacks re-run a declined request on
  // a fallback model chosen by the API, inside the same call.
  if (!cfg.apiKey) throw new Error('Für Anthropic wird ein API-Schlüssel benötigt (Einstellungen → KI).');
  // Loaded on demand so the SDK isn't part of the initial bundle.
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  const client = new Anthropic({
    apiKey: cfg.apiKey,
    baseURL: trimSlash(cfg.baseUrl) || undefined,
    dangerouslyAllowBrowser: typeof window !== 'undefined',
  });
  const stream = client.beta.messages.stream(
    {
      model: cfg.model,
      max_tokens: 64000,
      system,
      messages,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    } as any,
    { signal },
  );
  for await (const ev of stream as AsyncIterable<any>) {
    if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta') yield ev.delta.text as string;
  }
  const final: any = await stream.finalMessage();
  if (final.stop_reason === 'refusal') {
    yield `\n\n_(Die Anfrage wurde vom Modell abgelehnt${final.stop_details?.category ? `: ${final.stop_details.category}` : ''}.)_`;
  }
}

export async function listModels(cfg: ProviderConfig): Promise<ModelInfo[]> {
  if (cfg.kind === 'ollama') {
    const res = await fetch(`${trimSlash(cfg.baseUrl)}/api/tags`);
    if (!res.ok) throw await httpError(res, 'Ollama');
    const j = await res.json();
    return (j.models ?? []).map((m: any) => ({ id: m.name, sizeBytes: m.size, family: m.details?.family, parameterSize: m.details?.parameter_size }));
  }
  if (cfg.kind === 'openai') {
    const headers: Record<string, string> = {};
    if (cfg.apiKey) headers.authorization = `Bearer ${cfg.apiKey}`;
    const res = await fetch(`${trimSlash(cfg.baseUrl)}/models`, { headers });
    if (!res.ok) throw await httpError(res, 'Server');
    const j = await res.json();
    return (j.data ?? []).map((m: any) => ({ id: m.id }));
  }
  if (!cfg.apiKey) return [{ id: 'claude-opus-5-5' }, { id: 'claude-sonnet-5-5' }, { id: 'claude-haiku-5-5' }];
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  const client = new Anthropic({ apiKey: cfg.apiKey, baseURL: trimSlash(cfg.baseUrl) || undefined, dangerouslyAllowBrowser: typeof window !== 'undefined' });
  const out: ModelInfo[] = [];
  for await (const m of client.models.list()) out.push({ id: m.id });
  return out;
}

/** Downloads an Ollama model, reporting progress (0..1). */
export async function* pullOllamaModel(baseUrl: string, model: string, signal?: AbortSignal): AsyncGenerator<{ status: string; progress?: number }> {
  const res = await fetch(`${trimSlash(baseUrl)}/api/pull`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model, stream: true }),
    signal,
  });
  if (!res.ok) throw await httpError(res, 'Ollama');
  for await (const line of readLines(res, signal)) {
    const j = JSON.parse(line);
    if (j.error) throw new Error(j.error);
    yield { status: j.status, progress: j.total ? j.completed / j.total : undefined };
  }
}

/** Models with a thinking mode. Off by default (profile.model.think): design actions need fast, direct JSON. */
const THINKING_MODELS = /^(qwen3|deepseek-r1|gpt-oss|magistral)/i;

/** Ollama request fields for the profile parameters. "think" is only sent to models that support it. */
export function ollamaOptions(model: string, p: ModelParams): { think?: boolean; options: { temperature: number; num_ctx: number } } {
  return { ...(THINKING_MODELS.test(model) ? { think: p.think } : {}), options: { temperature: p.temperature, num_ctx: p.num_ctx } };
}

export interface LocalModel {
  id: string;
  label: string;
  download: string;
  minRamGb: number;
  /** VRAM for the whole model on the GPU. Below that Ollama splits it between GPU and CPU (slower). */
  minVramGb: number;
  note: string;
}

/** Curated local models with honest hardware guidance (shown before download). All of them can do tool/JSON work. */
export const RECOMMENDED_LOCAL_MODELS: LocalModel[] = [
  { id: 'qwen3.5:4b', label: 'Qwen 3.5 4B', download: '3.4 GB', minRamGb: 8, minVramGb: 4, note: 'Schnell, auch auf schwächeren GPUs. Gut für kleine Änderungen.' },
  { id: 'qwen3.5:9b', label: 'Qwen 3.5 9B', download: '6.6 GB', minRamGb: 16, minVramGb: 8, note: 'Bester Allrounder für 8 GB VRAM: Chat, Layouts, zuverlässiges JSON, versteht Bilder.' },
  { id: 'qwen3:8b', label: 'Qwen 3 8B', download: '5.2 GB', minRamGb: 16, minVramGb: 7, note: 'Bewährte Alternative mit gutem Tool-Einsatz.' },
  { id: 'qwen2.5:7b', label: 'Qwen 2.5 7B', download: '4.7 GB', minRamGb: 16, minVramGb: 6, note: 'Älter, aber stabil und sparsam.' },
  { id: 'qwen3.5:27b', label: 'Qwen 3.5 27B', download: '17 GB', minRamGb: 32, minVramGb: 20, note: 'Deutlich klüger, braucht aber eine große GPU. Mit 8 GB VRAM sehr langsam.' },
];

/** Picks the strongest model that fully fits the GPU (or RAM when no GPU memory is known). */
export function recommendLocalModel(hw: { totalMemGb?: number; vramGb?: number } | null): LocalModel {
  const fits = RECOMMENDED_LOCAL_MODELS.filter((m) => (hw?.totalMemGb ?? 0) >= m.minRamGb && (hw?.vramGb === undefined ? m.minVramGb <= 4 : hw.vramGb >= m.minVramGb));
  const order = ['qwen3.5:27b', 'qwen3.5:9b', 'qwen3:8b', 'qwen2.5:7b', 'qwen3.5:4b'];
  return order.map((id) => fits.find((m) => m.id === id)).find(Boolean) ?? RECOMMENDED_LOCAL_MODELS[0];
}
