// Thin platform layer: Electron (via the preload bridge) or plain browser.
import { formatHits } from './ai/knowledge';
import { applyPatch, loadProfile, popHistory, pushHistory, validateProfile, type AgentProfile, type ProfileHistoryEntry } from './ai/profile';
import type { SearchResult } from './ai/webparse';
import { streamChat, listModels, pullOllamaModel, PROVIDER_DEFAULTS, type ChatMessage, type ModelInfo, type ProviderConfig, type ProviderKind } from './ai/providers';

export interface AISettings {
  active: ProviderKind;
  providers: Record<ProviderKind, { baseUrl: string; model: string; apiKey?: string; hasKey?: boolean }>;
  /** Desktop only. The token is write-only: the renderer only learns whether one is stored. */
  github?: { repo: string; branch: string; folder: string; token?: string; hasToken?: boolean };
}

export interface McpServerStatus {
  name: string;
  command: string;
  args: string[];
  enabled: boolean;
  autoApprove: boolean;
  source?: string;
  status: 'off' | 'connecting' | 'connected' | 'error';
  error?: string;
  tools: { name: string; description: string; params: string }[];
}

export interface HardwareInfo {
  platform: string;
  arch: string;
  cpus: number;
  cpuModel: string;
  totalMemGb: number;
  freeMemGb: number;
  gpu?: string;
  vramGb?: number;
}

export interface LibraryProject {
  id: string;
  name: string;
  createdAt: number;
}

export interface LibraryChat {
  id: string;
  title: string;
  projectId: string | null;
  updatedAt: number;
}

export interface LibraryIndex {
  projects: LibraryProject[];
  chats: LibraryChat[];
}

export interface KnowledgeSourceInfo {
  id: string;
  name: string;
  kind: 'builtin' | 'folder' | 'files';
  paths: string[];
  files: number;
  chunks: number;
  enabled: boolean;
  addedAt: number;
}

export interface FigImportFrame {
  id: string;
  name: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  svg: string;
}
export interface FigImportResult {
  name: string;
  file: string;
  pages: { name: string; frames: FigImportFrame[] }[];
  notes: string[];
  missingFonts: string[];
  skipped: number;
}

export interface NovaBridge {
  isElectron: true;
  openProject: () => Promise<{ path: string; content: string } | null>;
  saveProject: (content: string, path: string | null, saveAs: boolean) => Promise<string | null>;
  saveFile: (data: string, defaultName: string, encoding: 'utf8' | 'base64') => Promise<string | null>;
  exportPdf: (svg: string, width: number, height: number, defaultName: string) => Promise<string | null>;
  autosave: (content: string) => Promise<void>;
  loadAutosave: () => Promise<string | null>;
  recent: () => Promise<string[]>;
  openPath: (path: string) => Promise<{ path: string; content: string } | null>;
  getSettings: () => Promise<AISettings>;
  setSettings: (s: AISettings) => Promise<AISettings>;
  hardware: () => Promise<HardwareInfo>;
  sttStatus: () => Promise<{ cli: boolean; ready: boolean; models: ('base' | 'small')[]; available: Record<'base' | 'small', { label: string; bytes: number }> }>;
  sttInstallModel: (reqId: string, model: 'base' | 'small') => Promise<('base' | 'small')[]>;
  sttTranscribe: (wavBase64: string, lang: string) => Promise<string>;
  onSttProgress: (cb: (reqId: string, p: { status: string; progress?: number }) => void) => () => void;
  voiceStatus: (recheck?: boolean) => Promise<{ edgeTts: boolean; version: string | null }>;
  voiceSpeak: (text: string, voice: string, rate: number) => Promise<string>;
  knowledgeStatus: () => Promise<KnowledgeSourceInfo[]>;
  knowledgeAddFiles: () => Promise<KnowledgeSourceInfo[]>;
  knowledgeAddFolder: () => Promise<KnowledgeSourceInfo[]>;
  knowledgeRefresh: (id: string) => Promise<KnowledgeSourceInfo[]>;
  knowledgeRemove: (id: string) => Promise<KnowledgeSourceInfo[]>;
  knowledgeSetEnabled: (id: string, on: boolean) => Promise<KnowledgeSourceInfo[]>;
  knowledgeSearch: (q: string, k?: number) => Promise<{ source: string; sourceName: string; file: string; text: string; score: number }[]>;
  figStatus: () => Promise<{ installed: boolean; path: string | null; version: string | null; downloadBytes: number | null; canDownload: boolean }>;
  figInstall: (reqId: string) => Promise<string>;
  figImport: (reqId: string, path?: string) => Promise<FigImportResult | null>;
  onFigProgress: (cb: (reqId: string, p: { status: string; progress?: number }) => void) => () => void;
  profileGet: () => Promise<{ profile: AgentProfile; versions: number }>;
  profileSet: (p: AgentProfile, reason?: string) => Promise<AgentProfile>;
  profileUpdate: (patch: unknown, reason?: string) => Promise<AgentProfile>;
  profileUndo: () => Promise<AgentProfile | null>;
  webSearch: (query: string) => Promise<SearchResult[]>;
  webFetch: (url: string) => Promise<{ url: string; title: string; text: string }>;
  mcpStatus: () => Promise<McpServerStatus[]>;
  mcpSet: (name: string, patch: { enabled?: boolean; autoApprove?: boolean }) => Promise<McpServerStatus[]>;
  mcpAdd: (name: string, command: string, args: string[]) => Promise<McpServerStatus[]>;
  mcpRemove: (name: string) => Promise<McpServerStatus[]>;
  mcpImportClaude: () => Promise<{ added: string[]; skipped: string[]; status: McpServerStatus[] }>;
  mcpCall: (server: string, tool: string, args: Record<string, unknown>) => Promise<string>;
  githubTest: () => Promise<{ login: string; repo?: string }>;
  githubPush: (name: string, files: { ext: string; data: string; encoding: 'utf8' | 'base64' }[]) => Promise<string[]>;
  aiStream: (reqId: string, system: string, messages: ChatMessage[]) => Promise<string>;
  aiAbort: (reqId: string) => void;
  onAiChunk: (cb: (reqId: string, text: string) => void) => () => void;
  aiListModels: () => Promise<ModelInfo[]>;
  aiPull: (reqId: string, model: string) => Promise<void>;
  onAiPull: (cb: (reqId: string, p: { status: string; progress?: number }) => void) => () => void;
  libraryReadIndex: () => Promise<LibraryIndex | null>;
  libraryWriteIndex: (index: LibraryIndex) => Promise<LibraryIndex>;
  libraryReadDoc: (id: string) => Promise<string | null>;
  libraryWriteDoc: (id: string, content: string) => Promise<void>;
  libraryReadChat: (id: string) => Promise<string | null>;
  libraryWriteChat: (id: string, content: string) => Promise<void>;
  libraryDelete: (id: string) => Promise<void>;
  setTitle: (t: string) => void;
  notify: (title: string, body: string) => void;
  onMenu: (cb: (cmd: string) => void) => () => void;
}

declare global {
  interface Window {
    nova?: NovaBridge;
  }
}

export const bridge = (): NovaBridge | undefined => (typeof window !== 'undefined' ? window.nova : undefined);
export const isElectron = () => !!bridge();

// ---------- Settings ----------

const LS_SETTINGS = 'nova.ai.settings';

export function defaultSettings(): AISettings {
  return {
    active: 'ollama',
    providers: {
      ollama: { baseUrl: PROVIDER_DEFAULTS.ollama.baseUrl, model: PROVIDER_DEFAULTS.ollama.model },
      openai: { baseUrl: PROVIDER_DEFAULTS.openai.baseUrl, model: PROVIDER_DEFAULTS.openai.model },
      anthropic: { baseUrl: PROVIDER_DEFAULTS.anthropic.baseUrl, model: PROVIDER_DEFAULTS.anthropic.model },
    },
  };
}

export async function getSettings(): Promise<AISettings> {
  const b = bridge();
  if (b) return b.getSettings();
  try {
    return { ...defaultSettings(), ...JSON.parse(localStorage.getItem(LS_SETTINGS) ?? '{}') };
  } catch {
    return defaultSettings();
  }
}

export async function saveSettings(s: AISettings): Promise<AISettings> {
  const b = bridge();
  if (b) return b.setSettings(s);
  localStorage.setItem(LS_SETTINGS, JSON.stringify(s));
  return s;
}

function activeConfig(s: AISettings): ProviderConfig {
  const p = s.providers[s.active];
  return { kind: s.active, baseUrl: p.baseUrl, model: p.model, apiKey: p.apiKey };
}

// ---------- Agent profile ----------
// Desktop: agent-profile.json in userData (validated in the main process).
// Browser build: localStorage with the same validation and history.

const LS_PROFILE = 'nova.agentProfile';
const LS_PROFILE_HISTORY = 'nova.agentProfileHistory';
const cleanIpcError = (e: any) => new Error(String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
const lsJson = (k: string) => {
  try {
    return JSON.parse(localStorage.getItem(k) ?? 'null');
  } catch {
    return null;
  }
};
const lsHistory = (): ProfileHistoryEntry[] => (Array.isArray(lsJson(LS_PROFILE_HISTORY)) ? lsJson(LS_PROFILE_HISTORY) : []);
function lsSave(next: AgentProfile, reason: string) {
  localStorage.setItem(LS_PROFILE_HISTORY, JSON.stringify(pushHistory(lsHistory(), loadProfile(lsJson(LS_PROFILE)), reason)));
  localStorage.setItem(LS_PROFILE, JSON.stringify(next));
  return next;
}
const profileChanged = () => typeof window !== 'undefined' && window.dispatchEvent(new Event('nova:profile-changed'));

export async function getProfile(): Promise<{ profile: AgentProfile; versions: number }> {
  const b = bridge();
  if (b) return b.profileGet();
  return { profile: loadProfile(lsJson(LS_PROFILE)), versions: lsHistory().length };
}

export async function saveProfile(p: unknown, reason = 'Einstellungen'): Promise<AgentProfile> {
  const b = bridge();
  let out: AgentProfile;
  if (b) out = await b.profileSet(p as AgentProfile, reason).catch((e) => Promise.reject(cleanIpcError(e)));
  else {
    const r = validateProfile(p);
    if (!r.ok) throw new Error(`Ungültiges Profil: ${r.error}`);
    out = lsSave(r.profile, reason);
  }
  profileChanged();
  return out;
}

/** Deep-merges a patch into the profile (validated). Used by update_profile and remember. */
export async function updateProfile(patch: unknown, reason = 'Änderung'): Promise<AgentProfile> {
  const b = bridge();
  let out: AgentProfile;
  if (b) out = await b.profileUpdate(patch, reason).catch((e) => Promise.reject(cleanIpcError(e)));
  else {
    const r = applyPatch(loadProfile(lsJson(LS_PROFILE)), patch);
    if (!r.ok) throw new Error(`Ungültige Profiländerung: ${r.error}`);
    out = lsSave(r.profile, reason);
  }
  profileChanged();
  return out;
}

export async function undoProfile(): Promise<AgentProfile | null> {
  const b = bridge();
  let out: AgentProfile | null;
  if (b) out = await b.profileUndo();
  else {
    const r = popHistory(lsHistory());
    out = r?.profile ?? null;
    if (r) {
      localStorage.setItem(LS_PROFILE, JSON.stringify(r.profile));
      localStorage.setItem(LS_PROFILE_HISTORY, JSON.stringify(r.history));
    }
  }
  if (out) profileChanged();
  return out;
}

// ---------- Internet (desktop only: requests run in the main process) ----------

export async function webSearch(query: string): Promise<SearchResult[]> {
  const b = bridge();
  if (!b) throw new Error('Internetzugriff gibt es nur in der Desktop-App.');
  return b.webSearch(query).catch((e) => Promise.reject(cleanIpcError(e)));
}

/** Searches the local knowledge library; returns passages formatted for the model ('' if none). */
export async function searchKnowledge(query: string, k = 3, max = 2200): Promise<string> {
  const b = bridge();
  if (!b?.knowledgeSearch) return '';
  const hits = await b.knowledgeSearch(query, k).catch(() => []);
  return formatHits(hits, (id) => hits.find((h) => h.source === id)?.sourceName ?? id, max);
}

export async function webFetch(url: string): Promise<{ url: string; title: string; text: string }> {
  const b = bridge();
  if (!b) throw new Error('Internetzugriff gibt es nur in der Desktop-App.');
  return b.webFetch(url).catch((e) => Promise.reject(cleanIpcError(e)));
}

// ---------- AI ----------

let reqCounter = 0;

export async function aiStream(system: string, messages: ChatMessage[], onText: (t: string) => void, signal: AbortSignal): Promise<string> {
  const b = bridge();
  if (b) {
    const reqId = `r${Date.now()}_${reqCounter++}`;
    let acc = '';
    const off = b.onAiChunk((id, t) => {
      if (id !== reqId) return;
      acc += t;
      onText(t);
    });
    const abort = () => b.aiAbort(reqId);
    signal.addEventListener('abort', abort);
    try {
      await b.aiStream(reqId, system, messages);
      return acc;
    } finally {
      off();
      signal.removeEventListener('abort', abort);
    }
  }
  const cfg = activeConfig(await getSettings());
  const params = (await getProfile()).profile.model;
  let acc = '';
  for await (const t of streamChat(cfg, system, messages, signal, params)) {
    acc += t;
    onText(t);
  }
  return acc;
}

export async function aiListModels(): Promise<ModelInfo[]> {
  const b = bridge();
  if (b) return b.aiListModels();
  return listModels(activeConfig(await getSettings()));
}

export async function aiPull(model: string, onProgress: (p: { status: string; progress?: number }) => void): Promise<void> {
  const b = bridge();
  if (b) {
    const reqId = `p${Date.now()}`;
    const off = b.onAiPull((id, p) => id === reqId && onProgress(p));
    try {
      await b.aiPull(reqId, model);
    } finally {
      off();
    }
    return;
  }
  const s = await getSettings();
  for await (const p of pullOllamaModel(s.providers.ollama.baseUrl, model)) onProgress(p);
}

export async function hardwareInfo(): Promise<HardwareInfo | null> {
  const b = bridge();
  if (b) return b.hardware();
  const nav: any = navigator;
  return {
    platform: nav.userAgentData?.platform ?? navigator.platform,
    arch: '?',
    cpus: navigator.hardwareConcurrency ?? 0,
    cpuModel: '',
    totalMemGb: nav.deviceMemory ?? 0,
    freeMemGb: 0,
  };
}

// ---------- Files ----------

export function downloadData(data: string, name: string, encoding: 'utf8' | 'base64', mime = 'application/octet-stream') {
  const blob =
    encoding === 'base64'
      ? new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type: mime })
      : new Blob([data], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export async function saveFile(data: string, name: string, encoding: 'utf8' | 'base64', mime?: string): Promise<string | null> {
  const b = bridge();
  if (b) return b.saveFile(data, name, encoding);
  downloadData(data, name, encoding, mime);
  return name;
}

export function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.click();
  });
}

export function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result as string);
    r.onerror = () => rej(r.error);
    r.readAsDataURL(file);
  });
}

const LS_AUTOSAVE = 'nova.autosave';

export async function autosave(content: string) {
  const b = bridge();
  if (b) return b.autosave(content);
  try {
    localStorage.setItem(LS_AUTOSAVE, content);
  } catch {
    /* quota exceeded: large embedded images – ignored in browser mode */
  }
}

export async function loadAutosave(): Promise<string | null> {
  const b = bridge();
  if (b) return b.loadAutosave();
  return localStorage.getItem(LS_AUTOSAVE);
}

// ---------- Chat library (Electron: userData/library, browser: localStorage) ----------

const LIB_ID = /^[a-z0-9-]{6,64}$/i;
const LS_LIB = 'nova.library';
const lsGet = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const lsSet = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* quota exceeded (large embedded images) – ignored in browser mode */
  }
};
const libId = (id: string) => {
  if (!LIB_ID.test(id)) throw new Error('Ungültige Chat-ID');
  return id;
};

export const library = {
  async readIndex(): Promise<LibraryIndex | null> {
    const b = bridge();
    if (b) return b.libraryReadIndex();
    try {
      const raw = lsGet(`${LS_LIB}.index`);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  },
  async writeIndex(index: LibraryIndex): Promise<void> {
    const b = bridge();
    if (b) return void (await b.libraryWriteIndex(index));
    lsSet(`${LS_LIB}.index`, JSON.stringify(index));
  },
  async readDoc(id: string): Promise<string | null> {
    const b = bridge();
    return b ? b.libraryReadDoc(libId(id)) : lsGet(`${LS_LIB}.doc.${libId(id)}`);
  },
  async writeDoc(id: string, content: string): Promise<void> {
    const b = bridge();
    if (b) return b.libraryWriteDoc(libId(id), content);
    lsSet(`${LS_LIB}.doc.${libId(id)}`, content);
  },
  async readChat(id: string): Promise<string | null> {
    const b = bridge();
    return b ? b.libraryReadChat(libId(id)) : lsGet(`${LS_LIB}.chat.${libId(id)}`);
  },
  async writeChat(id: string, content: string): Promise<void> {
    const b = bridge();
    if (b) return b.libraryWriteChat(libId(id), content);
    lsSet(`${LS_LIB}.chat.${libId(id)}`, content);
  },
  async remove(id: string): Promise<void> {
    const b = bridge();
    if (b) return b.libraryDelete(libId(id));
    try {
      localStorage.removeItem(`${LS_LIB}.doc.${id}`);
      localStorage.removeItem(`${LS_LIB}.chat.${id}`);
    } catch {
      /* ignore */
    }
  },
};
