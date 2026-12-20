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
  ollama: { baseUrl: 'http://127.0.0.1:11434', model: 'qwen2.5:7b', label: 'Ollama (lokal)', local: true },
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
export async function* streamChat(cfg: ProviderConfig, system: string, messages: ChatMessage[], signal?: AbortSignal): AsyncGenerator<string> {
  if (cfg.kind === 'ollama') {
    let res: Response;
    try {
      res = await fetch(`${trimSlash(cfg.baseUrl)}/api/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: cfg.model, stream: true, messages: [{ role: 'system', content: system }, ...messages], options: { temperature: 0.4, num_ctx: 16384 } }),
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
        body: JSON.stringify({ model: cfg.model, stream: true, temperature: 0.4, messages: [{ role: 'system', content: system }, ...messages] }),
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

  // Anthropic (official SDK). Server-side fallbacks re-run a declined request on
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

/** Curated local models with honest hardware guidance (shown before download). */
export const RECOMMENDED_LOCAL_MODELS = [
  { id: 'qwen2.5:3b', label: 'Qwen 2.5 3B', download: '1.9 GB', minRamGb: 8, note: 'Schnell, auch ohne GPU nutzbar. Einfache Layouts.' },
  { id: 'llama3.2:3b', label: 'Llama 3.2 3B', download: '2.0 GB', minRamGb: 8, note: 'Leicht, gut für kurze Änderungen.' },
  { id: 'qwen2.5:7b', label: 'Qwen 2.5 7B', download: '4.7 GB', minRamGb: 16, note: 'Empfohlen: zuverlässiges JSON, gute Layouts. GPU mit 6 GB+ VRAM ideal.' },
  { id: 'qwen2.5-coder:14b', label: 'Qwen 2.5 Coder 14B', download: '9.0 GB', minRamGb: 24, note: 'Bessere Planung komplexer Seiten. GPU mit 12 GB+ VRAM empfohlen.' },
  { id: 'gemma3:12b', label: 'Gemma 3 12B', download: '8.1 GB', minRamGb: 24, note: 'Starke Gestaltungsideen. GPU mit 10 GB+ VRAM empfohlen.' },
];
