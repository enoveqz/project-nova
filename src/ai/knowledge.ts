// Local knowledge library: the user's own files, split into chunks and found by
// keyword search (BM25). No embeddings model and no download needed, everything
// stays on the machine. Pure logic here; file IO lives in electron/knowledge.ts.

export interface KnowledgeChunk {
  /** Source id. */
  s: string;
  /** File path relative to the source. */
  f: string;
  /** Chunk text. */
  t: string;
}

export interface KnowledgeHit {
  source: string;
  file: string;
  text: string;
  score: number;
}

export const TEXT_EXTENSIONS = ['md', 'markdown', 'txt', 'json', 'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'mts', 'css', 'scss', 'html', 'py', 'rs', 'yml', 'yaml', 'toml', 'csv', 'xml', 'svg', 'sh', 'ps1'];
export const SKIP_DIRS = ['node_modules', '.git', 'dist', 'dist-electron', 'release', 'build', 'out', '.next', '.cache', 'target', '__pycache__', '.venv', 'venv'];

const CHUNK = 900;
const OVERLAP = 150;

/** Splits text at headings and paragraphs into chunks of about CHUNK characters. */
export function chunkText(text: string, size = CHUNK, overlap = OVERLAP): string[] {
  const clean = text.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!clean) return [];
  if (clean.length <= size) return [clean];
  const blocks = clean.split(/\n(?=#{1,6}\s)|\n\n/);
  const out: string[] = [];
  let cur = '';
  const push = () => {
    if (cur.trim()) out.push(cur.trim());
  };
  for (const b of blocks) {
    if (b.length > size) {
      push();
      cur = '';
      for (let i = 0; i < b.length; i += size - overlap) out.push(b.slice(i, i + size).trim());
      continue;
    }
    if (cur.length + b.length + 2 > size) {
      push();
      // Keep the tail of the previous chunk as context.
      cur = cur.slice(-overlap) + '\n\n' + b;
    } else cur = cur ? `${cur}\n\n${b}` : b;
  }
  push();
  return out.filter((c) => c.length > 20);
}

const STOP = new Set(
  'der die das und oder aber ein eine einen einem einer eines ist sind war wie was wer wo wann warum mit von zu im in am an auf für fur aus bei nach vor über ueber unter nicht kein keine ich du er sie es wir ihr mir mich dir dich mein dein sein auch noch nur so dann denn wenn als dass da hier mal bitte kann kannst soll sollte will willst alles etwas mach mache machen gibt geht gut neu sag zeig welche welcher welches the a an and or of to in on for is are be this that with it as at by from'.split(
    ' ',
  ),
);

/** Lower-case word tokens without stop words; splits camelCase and snake_case. */
export function tokenize(text: string): string[] {
  return text
    .replace(/([a-zäöü])([A-ZÄÖÜ])/g, '$1 $2')
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1 && !STOP.has(w));
}

/** Small BM25 index over chunks. */
export class KnowledgeIndex {
  private docs: { tf: Map<string, number>; len: number }[] = [];
  private df = new Map<string, number>();
  private avg = 1;

  constructor(public chunks: KnowledgeChunk[]) {
    let total = 0;
    for (const c of chunks) {
      const tf = new Map<string, number>();
      const toks = tokenize(`${c.f} ${c.t}`);
      for (const w of toks) tf.set(w, (tf.get(w) ?? 0) + 1);
      for (const w of tf.keys()) this.df.set(w, (this.df.get(w) ?? 0) + 1);
      this.docs.push({ tf, len: toks.length });
      total += toks.length;
    }
    this.avg = chunks.length ? total / chunks.length : 1;
  }

  search(query: string, k = 4, sources?: Set<string>, minScore = 0): KnowledgeHit[] {
    const q = [...new Set(tokenize(query))];
    if (!q.length) return [];
    const N = this.docs.length;
    const k1 = 1.4,
      b = 0.75;
    const scored: { i: number; score: number }[] = [];
    this.docs.forEach((d, i) => {
      if (sources && !sources.has(this.chunks[i].s)) return;
      let score = 0;
      for (const w of q) {
        const f = d.tf.get(w);
        if (!f) continue;
        const n = this.df.get(w) ?? 0;
        const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
        score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * d.len) / this.avg)));
      }
      if (score > minScore) scored.push({ i, score });
    });
    return scored
      .sort((x, y) => y.score - x.score)
      .slice(0, k)
      .map(({ i, score }) => ({ source: this.chunks[i].s, file: this.chunks[i].f, text: this.chunks[i].t, score }));
  }
}

/** Formats hits for the model, capped to `max` characters. */
export function formatHits(hits: KnowledgeHit[], sourceName: (id: string) => string, max = 2400): string {
  let left = max;
  const parts: string[] = [];
  for (const h of hits) {
    if (left < 200) break;
    const text = h.text.length > left - 80 ? `${h.text.slice(0, left - 80)} …` : h.text;
    const block = `[${sourceName(h.source)} › ${h.file}]\n${text}`;
    parts.push(block);
    left -= block.length;
  }
  return parts.join('\n\n');
}
