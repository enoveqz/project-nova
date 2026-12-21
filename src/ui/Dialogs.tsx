import { useEffect, useState, type ReactNode } from 'react';
import { PROVIDER_DEFAULTS, RECOMMENDED_LOCAL_MODELS, recommendLocalModel, type ModelInfo, type ProviderKind } from '../ai/providers';
import { aiListModels, aiPull, bridge, getProfile, getSettings, hardwareInfo, isElectron, saveProfile, saveSettings, undoProfile, type AISettings, type HardwareInfo, type KnowledgeSourceInfo, type McpServerStatus } from '../platform';
import { DEFAULT_ABOUT, validateProfile, type AgentProfile } from '../ai/profile';
import { loadPrefs, migrateMemoryToProfile, updatePrefs } from './prefs';
import { useEditor } from '../store/editor';
import { exportAs, type ExportFormat } from './actions';
import { Icon } from './icons';
import { DEFAULT_VOICE, EDGE_VOICES, edgeTtsAvailable, speak } from './voice';

function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onPointerDown={onClose}>
      <div className={`modal glass ${wide ? 'wide' : ''}`} onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()} role="dialog" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} title="Schließen"><Icon name="close" /></button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

export function ExportDialog({ onClose }: { onClose: () => void }) {
  const hasSel = useEditor((s) => s.selection.length > 0);
  const [format, setFormat] = useState<ExportFormat>('png');
  const [scope, setScope] = useState<'page' | 'selection'>(hasSel ? 'selection' : 'page');
  const [scale, setScale] = useState(2);
  const [busy, setBusy] = useState(false);
  const formats: { f: ExportFormat; label: string; hint: string }[] = [
    { f: 'png', label: 'PNG', hint: 'Rastergrafik mit Transparenz' },
    { f: 'jpeg', label: 'JPEG', hint: 'Kleine Dateien, für Fotos' },
    { f: 'svg', label: 'SVG', hint: 'Vektor, für Web & Weiterbearbeitung' },
    { f: 'pdf', label: 'PDF', hint: isElectron() ? 'Vektor-PDF in Originalgröße' : 'Über den Druckdialog des Browsers' },
    { f: 'nova', label: 'NOVA', hint: 'Projektdatei mit allen Ebenen & 3D' },
  ];
  return (
    <Modal title="Exportieren" onClose={onClose}>
      <div className="format-grid">
        {formats.map((x) => (
          <button key={x.f} className={`format-tile ${format === x.f ? 'active' : ''}`} onClick={() => setFormat(x.f)}>
            <b>{x.label}</b>
            <span>{x.hint}</span>
          </button>
        ))}
      </div>
      {format !== 'nova' && (
        <div className="form-rows">
          <label>
            Bereich
            <select className="select" value={scope} onChange={(e) => setScope(e.target.value as any)}>
              <option value="page">Ganze Seite</option>
              <option value="selection" disabled={!hasSel}>Auswahl</option>
            </select>
          </label>
          {(format === 'png' || format === 'jpeg') && (
            <label>
              Auflösung
              <select className="select" value={scale} onChange={(e) => setScale(Number(e.target.value))}>
                <option value={1}>1×</option>
                <option value={2}>2× (Retina)</option>
                <option value={3}>3×</option>
                <option value={4}>4×</option>
              </select>
            </label>
          )}
        </div>
      )}
      <div className="modal-foot">
        <button onClick={onClose}>Abbrechen</button>
        <button
          className="primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            await exportAs(format, scope, scale);
            setBusy(false);
            onClose();
          }}
        >
          <Icon name="download" /> Exportieren
        </button>
      </div>
    </Modal>
  );
}

export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const [s, setS] = useState<AISettings | null>(null);
  const [keyInput, setKeyInput] = useState<Record<string, string>>({});
  const [hw, setHw] = useState<HardwareInfo | null>(null);
  const [models, setModels] = useState<ModelInfo[] | null>(null);
  const [modelsErr, setModelsErr] = useState<string | null>(null);
  const [pull, setPull] = useState<{ model: string; status: string; progress?: number } | null>(null);
  const [saved, setSaved] = useState(false);
  const [ghToken, setGhToken] = useState<string | undefined>(undefined);
  const [ghStatus, setGhStatus] = useState<string | null>(null);

  useEffect(() => {
    getSettings().then(setS);
    hardwareInfo().then(setHw);
  }, []);

  const refreshModels = async () => {
    setModels(null);
    setModelsErr(null);
    try {
      setModels(await aiListModels());
    } catch (e: any) {
      setModelsErr(e.message?.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') ?? String(e));
    }
  };

  useEffect(() => {
    if (s) refreshModels();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s?.active]);

  if (!s) return null;
  const kind = s.active;
  const p = s.providers[kind];

  const persist = async (next: AISettings, keys = keyInput) => {
    const withKeys: AISettings = { ...next, providers: { ...next.providers } };
    for (const [k, v] of Object.entries(keys)) if (v !== undefined) withKeys.providers[k as ProviderKind] = { ...withKeys.providers[k as ProviderKind], apiKey: v };
    if (withKeys.github && ghToken !== undefined) withKeys.github = { ...withKeys.github, token: ghToken };
    const r = await saveSettings(withKeys);
    setS(isElectron() ? r : withKeys);
    setKeyInput({});
    setGhToken(undefined);
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
    window.dispatchEvent(new Event('nova:settings-changed'));
  };

  const setProv = (patch: Partial<AISettings['providers'][ProviderKind]>) => setS({ ...s, providers: { ...s.providers, [kind]: { ...p, ...patch } } });

  const gh = s.github ?? { repo: '', branch: 'main', folder: 'nova' };
  const setGh = (patch: Partial<NonNullable<AISettings['github']>>) => setS({ ...s, github: { ...gh, ...patch } });
  const testGitHub = async () => {
    setGhStatus('Prüfe…');
    try {
      await persist({ ...s, github: gh });
      const r = await bridge()!.githubTest();
      setGhStatus(`✓ Angemeldet als ${r.login}${r.repo ? ` · Repository ${r.repo} gefunden` : ''}`);
    } catch (e: any) {
      setGhStatus(`✗ ${String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')}`);
    }
  };
  const best = recommendLocalModel(hw);

  const doPull = async (model: string, sizeLabel: string, minRam: number) => {
    const ram = hw?.totalMemGb ?? 0;
    const warn = ram && ram < minRam ? `\n\nAchtung: Dein System hat ${ram} GB RAM, empfohlen sind mindestens ${minRam} GB. Das Modell läuft eventuell sehr langsam.` : '';
    if (!window.confirm(`Modell "${model}" herunterladen?\nDownload: ca. ${sizeLabel}, empfohlen: ${minRam} GB RAM.${warn}`)) return;
    setPull({ model, status: 'starte…' });
    try {
      await aiPull(model, (x) => setPull({ model, status: x.status, progress: x.progress }));
      setPull(null);
      await persist({ ...s, providers: { ...s.providers, ollama: { ...s.providers.ollama, model } } });
      refreshModels();
    } catch (e: any) {
      setPull({ model, status: `Fehler: ${e.message}` });
    }
  };

  return (
    <Modal title="Einstellungen · KI-Modelle" onClose={onClose} wide>
      <div className="settings-grid">
        <div>
          <div className="section-title">Anbieter</div>
          <div className="provider-list">
            {(Object.keys(PROVIDER_DEFAULTS) as ProviderKind[]).map((k) => (
              <button key={k} className={`provider-tile ${kind === k ? 'active' : ''}`} onClick={() => persist({ ...s, active: k })}>
                <b>{PROVIDER_DEFAULTS[k].label}</b>
                <span>{PROVIDER_DEFAULTS[k].local ? 'Läuft auf deinem Rechner, offline nutzbar' : 'Cloud, benötigt API-Schlüssel & Internet'}</span>
              </button>
            ))}
          </div>

          <div className="section-title" style={{ marginTop: 18 }}>Verbindung</div>
          <div className="form-rows">
            <label>
              Server-Adresse
              <input value={p.baseUrl} onChange={(e) => setProv({ baseUrl: e.target.value })} />
            </label>
            <label>
              Modell
              <input value={p.model} list="model-options" onChange={(e) => setProv({ model: e.target.value })} />
              <datalist id="model-options">{models?.map((m) => <option key={m.id} value={m.id} />)}</datalist>
            </label>
            {kind !== 'ollama' && (
              <label>
                API-Schlüssel {p.hasKey || p.apiKey ? <span className="ok-pill">gespeichert</span> : null}
                <input type="password" placeholder={p.hasKey || p.apiKey ? '•••••••• (neu eingeben zum Ersetzen)' : kind === 'anthropic' ? 'sk-ant-…' : 'optional'} value={keyInput[kind] ?? ''} onChange={(e) => setKeyInput({ ...keyInput, [kind]: e.target.value })} />
              </label>
            )}
          </div>
          {kind !== 'ollama' && (
            <p className="muted small">
              {isElectron()
                ? 'Schlüssel werden nur im Hauptprozess gespeichert und mit dem Schlüsselbund des Betriebssystems verschlüsselt. Die Oberfläche sieht sie nie.'
                : 'Browser-Modus: Der Schlüssel liegt im localStorage dieses Browsers. Für echte Nutzung die Desktop-App verwenden.'}
            </p>
          )}
          <div className="modal-foot left">
            <button className="primary" onClick={() => persist(s)}>
              {saved ? <><Icon name="check" /> Gespeichert</> : 'Speichern'}
            </button>
            <button onClick={refreshModels}>Verbindung testen</button>
          </div>
          <div className="conn-status">
            {modelsErr ? (
              <p className="error-text"><Icon name="alert" size={13} /> {modelsErr}</p>
            ) : models ? (
              <p className="ok-text"><Icon name="check" size={13} /> Verbunden · {models.length} Modell(e) verfügbar</p>
            ) : (
              <p className="muted small">Prüfe Verbindung…</p>
            )}
          </div>

          <AgentProfileSection />
          {isElectron() && <KnowledgeSection />}
          <AssistantSection />
          <VoiceSection />
          {isElectron() && <McpSection />}

          {isElectron() && (
            <>
              <div className="section-title" style={{ marginTop: 18 }}>GitHub</div>
              <div className="form-rows">
                <label>
                  Repository
                  <input placeholder="besitzer/name" value={gh.repo} onChange={(e) => setGh({ repo: e.target.value })} />
                </label>
                <label>
                  Branch
                  <input value={gh.branch} onChange={(e) => setGh({ branch: e.target.value })} />
                </label>
                <label>
                  Ordner im Repository
                  <input value={gh.folder} onChange={(e) => setGh({ folder: e.target.value })} />
                </label>
                <label>
                  Token {gh.hasToken ? <span className="ok-pill">gespeichert</span> : null}
                  <input type="password" placeholder={gh.hasToken ? '•••••••• (neu eingeben zum Ersetzen)' : 'github_pat_…'} value={ghToken ?? ''} onChange={(e) => setGhToken(e.target.value)} />
                </label>
              </div>
              <p className="muted small">
                Erstelle auf <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer">github.com</a> einen Fine-grained Token nur für dieses eine Repository mit der Berechtigung „Contents: Read and write“. Er wird verschlüsselt gespeichert. „Auf GitHub sichern“ lädt dann das Projekt und eine SVG-Vorschau hoch.
              </p>
              <div className="modal-foot left">
                <button onClick={testGitHub}>Speichern & testen</button>
              </div>
              {ghStatus && <p className={ghStatus.startsWith('✗') ? 'error-text' : 'ok-text'}>{ghStatus}</p>}
            </>
          )}
        </div>

        <div>
          <div className="section-title">Hardware</div>
          {hw ? (
            <div className="hw">
              <div className="kv"><span>System</span><b>{hw.platform} {hw.arch !== '?' ? hw.arch : ''}</b></div>
              <div className="kv"><span>CPU</span><b>{hw.cpus} Kerne {hw.cpuModel && `· ${hw.cpuModel}`}</b></div>
              <div className="kv"><span>Arbeitsspeicher</span><b>{hw.totalMemGb ? `${hw.totalMemGb} GB` : 'unbekannt'}</b></div>
              <div className="kv"><span>GPU</span><b>{hw.gpu ?? 'unbekannt'}</b></div>
              {hw.vramGb !== undefined && <div className="kv"><span>Grafikspeicher</span><b>{hw.vramGb} GB VRAM</b></div>}
              {kind === 'ollama' && <div className="kv"><span>Empfohlen für diesen PC</span><b>{best.label}</b></div>}
              <p className="muted small">Ollama nutzt automatisch die GPU (NVIDIA CUDA, AMD ROCm, Apple Metal) und fällt sonst auf die CPU zurück.</p>
            </div>
          ) : (
            <p className="muted">…</p>
          )}

          {kind === 'ollama' && (
            <>
              <div className="section-title" style={{ marginTop: 18 }}>Lokale Modelle</div>
              {modelsErr && (
                <p className="muted small">
                  Ollama ist nicht erreichbar. Installiere es von <a href="https://ollama.com/download" target="_blank" rel="noreferrer">ollama.com/download</a>, starte es, und teste die Verbindung erneut.
                </p>
              )}
              <div className="model-list">
                {RECOMMENDED_LOCAL_MODELS.map((m) => {
                  const installed = models?.some((x) => x.id === m.id || x.id === `${m.id}:latest`);
                  const tooBig = !!hw?.totalMemGb && hw.totalMemGb < m.minRamGb;
                  return (
                    <div key={m.id} className={`model-row ${p.model === m.id ? 'active' : ''}`}>
                      <div>
                        <b>{m.label}</b> <code>{m.id}</code> {m.id === best.id && <span className="ok-pill">passt zu deinem PC</span>}
                        <p className="muted small">{m.note} Download ca. {m.download} · ab {m.minRamGb} GB RAM · {m.minVramGb} GB VRAM{tooBig ? ' · ⚠ mehr RAM empfohlen' : ''}{hw?.vramGb !== undefined && hw.vramGb < m.minVramGb ? ' · ⚠ passt nicht ganz in die GPU, läuft langsamer' : ''}</p>
                      </div>
                      {installed ? (
                        <button disabled={p.model === m.id} onClick={() => persist({ ...s, providers: { ...s.providers, ollama: { ...p, model: m.id } } })}>{p.model === m.id ? 'Aktiv' : 'Verwenden'}</button>
                      ) : (
                        <button disabled={!!pull || !!modelsErr} onClick={() => doPull(m.id, m.download, m.minRamGb)}>Laden</button>
                      )}
                    </div>
                  );
                })}
              </div>
              {pull && (
                <div className="pull-progress">
                  <span>{pull.model}: {pull.status}</span>
                  {pull.progress !== undefined && <progress value={pull.progress} max={1} />}
                </div>
              )}
              {!!models?.length && (
                <>
                  <div className="section-title" style={{ marginTop: 14 }}>Installiert</div>
                  {models.map((m) => (
                    <div key={m.id} className="kv">
                      <span>{m.id}</span>
                      <b>{m.parameterSize ?? ''} {m.sizeBytes ? `${(m.sizeBytes / 1e9).toFixed(1)} GB` : ''}</b>
                    </div>
                  ))}
                </>
              )}
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}

const clean = (e: any) => String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

/**
 * The self-improving agent profile: persona, rules, preferences, model params
 * and tool switches as validated JSON, with undo (last 20 versions).
 */
function AboutEditor({ profile, onSave }: { profile: AgentProfile; onSave: (about: string) => void }) {
  const [about, setAbout] = useState(profile.about);
  useEffect(() => setAbout(profile.about), [profile.about]);
  return (
    <>
      <div className="small" style={{ fontWeight: 600, margin: '4px 0' }}>Über mich</div>
      <p className="muted small">Was das Modell über dich wissen soll. Es bekommt diesen Text bei jeder Anfrage.</p>
      <textarea className="settings-textarea" rows={7} value={about} onChange={(e) => setAbout(e.target.value)} aria-label="Über mich" maxLength={3000} />
      <div className="modal-foot left" style={{ marginBottom: 10 }}>
        <button disabled={about === profile.about} onClick={() => onSave(about)}>Speichern</button>
        {about !== DEFAULT_ABOUT && <button className="ghost" onClick={() => setAbout(DEFAULT_ABOUT)}>Standardtext</button>}
      </div>
    </>
  );
}

function KnowledgeSection() {
  const [sources, setSources] = useState<KnowledgeSourceInfo[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const b = bridge()!;
  useEffect(() => {
    b.knowledgeStatus().then(setSources, () => undefined);
  }, []);
  const run = async (f: () => Promise<KnowledgeSourceInfo[]>, ok?: string) => {
    setBusy(true);
    setNote(null);
    try {
      const before = sources.length;
      const next = await f();
      setSources(next);
      if (ok && next.length !== before) setNote(`✓ ${ok}`);
    } catch (e) {
      setNote(`✗ ${clean(e)}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div className="section-title" style={{ marginTop: 18 }}>Wissen</div>
      <p className="muted small">Deine Dateien als Nachschlagewerk: Vor jeder Antwort sucht NOVA darin passende Stellen und nutzt sie. Alles bleibt lokal, nichts wird hochgeladen.</p>
      <div className="kb-list">
        {sources.map((s) => (
          <div key={s.id} className="kb-row">
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 1, minWidth: 0 }}>
              <input type="checkbox" checked={s.enabled} onChange={(e) => run(() => b.knowledgeSetEnabled(s.id, e.target.checked))} />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={s.paths.join('\n')}>{s.name}</span>
              <span className="muted small">
                {s.files} Datei{s.files === 1 ? '' : 'en'}
              </span>
            </label>
            {s.kind !== 'builtin' && (
              <>
                <button className="ghost small" disabled={busy} onClick={() => run(() => b.knowledgeRefresh(s.id))} title="Neu einlesen">
                  Neu einlesen
                </button>
                <button className="ghost small" disabled={busy} onClick={() => window.confirm(`„${s.name}“ aus der Bibliothek entfernen? Deine Dateien bleiben unverändert.`) && run(() => b.knowledgeRemove(s.id))}>
                  Entfernen
                </button>
              </>
            )}
          </div>
        ))}
      </div>
      <div className="modal-foot left">
        <button disabled={busy} onClick={() => run(() => b.knowledgeAddFolder(), 'Ordner hinzugefügt')}>Ordner hinzufügen…</button>
        <button disabled={busy} onClick={() => run(() => b.knowledgeAddFiles(), 'Dateien hinzugefügt')}>Dateien hinzufügen…</button>
      </div>
      {busy && <p className="muted small">Wird eingelesen …</p>}
      {note && <p className={note.startsWith('✗') ? 'error-text small' : 'ok-text small'}>{note}</p>}
    </>
  );
}

function AgentProfileSection() {
  const [profile, setProfile] = useState<AgentProfile | null>(null);
  const [versions, setVersions] = useState(0);
  const [text, setText] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const load = async () => {
    await migrateMemoryToProfile().catch(() => undefined);
    const r = await getProfile();
    setProfile(r.profile);
    setVersions(r.versions);
    setText(JSON.stringify(r.profile, null, 2));
  };
  useEffect(() => {
    load();
    const on = () => load();
    window.addEventListener('nova:profile-changed', on);
    return () => window.removeEventListener('nova:profile-changed', on);
  }, []);
  let parseError: string | null = null;
  try {
    const v = validateProfile(JSON.parse(text || '{}'));
    if (!v.ok) parseError = v.error;
  } catch (e: any) {
    parseError = `Kein gültiges JSON (${e.message})`;
  }
  const dirty = !!profile && text !== JSON.stringify(profile, null, 2);
  const run = async (f: () => Promise<unknown>, ok: string) => {
    try {
      await f();
      await load();
      setNote(`✓ ${ok}`);
    } catch (e) {
      setNote(`✗ ${clean(e)}`);
    }
  };
  if (!profile) return null;
  return (
    <>
      <div className="section-title" style={{ marginTop: 18 }}>Agenten-Profil</div>
      <p className="muted small">Persönlichkeit, Regeln, Vorlieben und Modell-Parameter. Der Assistent darf es selbst verbessern, wenn du ihn darum bittest („Optimier dich …“), aber nie Programmcode ändern.</p>
      <label style={{ display: 'flex', alignItems: 'center', gap: 6, margin: '6px 0 10px' }}>
        <input
          type="checkbox"
          checked={profile.tools.web}
          onChange={(e) => run(() => saveProfile({ ...profile, tools: { ...profile.tools, web: e.target.checked } }, e.target.checked ? 'Internet an' : 'Internet aus'), e.target.checked ? 'Internetzugriff an' : 'Internetzugriff aus')}
        />{' '}
        Internetzugriff (Websuche und Seiten lesen, nur lesend)
      </label>
      <AboutEditor profile={profile} onSave={(about) => run(() => saveProfile({ ...profile, about }, 'Über mich'), 'Über mich gespeichert')} />
      <textarea className="settings-textarea" style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12 }} spellCheck={false} rows={12} value={text} onChange={(e) => setText(e.target.value)} aria-label="Agenten-Profil (JSON)" />
      {parseError && <p className="error-text small">{parseError}</p>}
      <div className="modal-foot left">
        <button disabled={!dirty || !!parseError} onClick={() => run(() => saveProfile(JSON.parse(text), 'Einstellungen'), 'Profil gespeichert')}>
          Profil speichern
        </button>
        <button disabled={!versions} onClick={() => run(() => undoProfile(), 'Letzte Änderung zurückgenommen')} title={`${versions} frühere Version${versions === 1 ? '' : 'en'}`}>
          Rückgängig
        </button>
        {dirty && <button className="ghost" onClick={() => setText(JSON.stringify(profile, null, 2))}>Verwerfen</button>}
      </div>
      {note && <p className={note.startsWith('✗') ? 'error-text small' : 'ok-text small'}>{note}</p>}
    </>
  );
}

/** The app's look (also changeable by chat). */
function VoiceSection() {
  const [p, setP] = useState(() => loadPrefs());
  const [edge, setEdge] = useState<boolean | null>(null);
  useEffect(() => {
    edgeTtsAvailable().then(setEdge);
  }, []);
  const set = (patch: Record<string, unknown>) => {
    updatePrefs(patch);
    setP(loadPrefs());
  };
  const engine = p.voiceEngine ?? 'edge';
  return (
    <>
      <div className="section-title" style={{ marginTop: 18 }}>Stimme</div>
      <p className="muted small">
        NOVA liest Antworten vor. Mit edge-tts (wie in deinem Voiceover-Skript) klingen die Stimmen natürlich; der Text geht dafür an Microsofts Sprachdienst. Die Windows-Stimmen laufen offline.
      </p>
      <div className="form-rows">
        <label>
          Engine
          <select className="select" value={engine} onChange={(e) => set({ voiceEngine: e.target.value })}>
            <option value="edge">edge-tts (natürlich, online)</option>
            <option value="system">Windows-Stimmen (offline)</option>
          </select>
        </label>
        {engine === 'edge' && (
          <label>
            Stimme
            <select className="select" value={p.voice ?? DEFAULT_VOICE} onChange={(e) => set({ voice: e.target.value })}>
              {EDGE_VOICES.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Tempo
          <input type="range" min={-50} max={50} step={5} value={p.voiceRate ?? 0} onChange={(e) => set({ voiceRate: Number(e.target.value) })} />
          <span className="muted small" style={{ minWidth: 40 }}>{(p.voiceRate ?? 0) > 0 ? '+' : ''}{p.voiceRate ?? 0} %</span>
        </label>
      </div>
      <label style={{ display: 'flex', alignItems: 'center', gap: 6, margin: '8px 0' }}>
        <input type="checkbox" checked={!!p.voiceAuto} onChange={(e) => set({ voiceAuto: e.target.checked })} /> Jede Antwort automatisch vorlesen
      </label>
      {engine === 'edge' && edge === false && (
        <p className="error-text small">
          edge-tts wurde nicht gefunden. Installiere es mit <code>python -m pip install edge-tts</code>{' '}
          <button className="link" onClick={() => edgeTtsAvailable(true).then(setEdge)}>Erneut prüfen</button>. Bis dahin nimmt NOVA die Windows-Stimmen.
        </p>
      )}
      {engine === 'edge' && edge && <p className="ok-text small">edge-tts gefunden.</p>}
      <div className="modal-foot left">
        <button onClick={() => speak('Hallo, ich bin NOVA. So klinge ich.', 'test').catch((e) => useEditor.getState().notify(clean(e), 'error'))}>Probehören</button>
      </div>
    </>
  );
}

function AssistantSection() {
  const [accent, setAccent] = useState(() => loadPrefs().accent ?? '#0071e3');
  const [glass, setGlass] = useState(() => loadPrefs().glass ?? 0.5);
  const [saved, setSaved] = useState(false);
  return (
    <>
      <div className="section-title" style={{ marginTop: 18 }}>Aussehen</div>
      <div className="form-rows">
        <label>
          Erscheinungsbild
          <select className="select" defaultValue={loadPrefs().theme ?? 'system'} onChange={(e) => updatePrefs({ theme: e.target.value })}>
            <option value="system">Wie System</option>
            <option value="light">Hell</option>
            <option value="dark">Dunkel</option>
          </select>
        </label>
        <label>
          Akzentfarbe
          <input type="color" value={accent} onChange={(e) => setAccent(e.target.value)} />
        </label>
        <label>
          Glas-Effekt
          <input type="range" min={0} max={1} step={0.05} value={glass} onChange={(e) => setGlass(Number(e.target.value))} />
        </label>
      </div>
      <p className="muted small">Du kannst das auch im Chat sagen, zum Beispiel „Mach die Akzentfarbe orange“ oder „Merk dir, dass ich dunkle Designs mag“.</p>
      <div className="modal-foot left">
        <button
          onClick={() => {
            updatePrefs({ accent, glass });
            setSaved(true);
            setTimeout(() => setSaved(false), 1500);
          }}
        >
          {saved ? 'Gespeichert' : 'Übernehmen'}
        </button>
      </div>
    </>
  );
}

/** MCP servers: import from Claude Desktop, add manually, switch on/off, approval mode. */
function McpSection() {
  const [list, setList] = useState<McpServerStatus[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [form, setForm] = useState({ name: '', command: '', args: '' });
  const b = bridge()!;
  const run = async (f: () => Promise<McpServerStatus[]>) => {
    setNote(null);
    try {
      setList(await f());
    } catch (e) {
      setNote(`✗ ${clean(e)}`);
    }
  };
  useEffect(() => {
    run(() => b.mcpStatus());
    const t = setInterval(() => b.mcpStatus().then(setList).catch(() => undefined), 3000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const label = { off: 'aus', connecting: 'startet…', connected: 'verbunden', error: 'Fehler' } as const;
  return (
    <>
      <div className="section-title" style={{ marginTop: 18 }}>MCP-Server (Blender &amp; Co.)</div>
      <p className="muted small">Damit steuert der Assistent andere Programme. Jeder Aufruf wird dir zur Bestätigung gezeigt, außer du erlaubst einem Server ausdrücklich „ohne Nachfrage“.</p>
      {list?.map((m) => (
        <div key={m.name} className="mcp-row">
          <div>
            <b>{m.name}</b> <span className={m.status === 'connected' ? 'ok-pill' : 'muted small'}>{label[m.status]}{m.status === 'connected' ? ` · ${m.tools.length} Werkzeuge` : ''}</span>
            <code title={`${m.command} ${m.args.join(' ')}`}>{m.command} {m.args.join(' ')}</code>
            {m.error && <p className="error-text small">{m.error}</p>}
          </div>
          <label><input type="checkbox" checked={m.enabled} onChange={(e) => run(() => b.mcpSet(m.name, { enabled: e.target.checked }))} /> an</label>
          <label title="Werkzeuge ohne Bestätigung ausführen"><input type="checkbox" checked={m.autoApprove} onChange={(e) => run(() => b.mcpSet(m.name, { autoApprove: e.target.checked }))} /> ohne Nachfrage</label>
          <button className="ghost" title="Entfernen" onClick={() => run(() => b.mcpRemove(m.name))}>✕</button>
        </div>
      ))}
      {list && !list.length && <p className="muted small">Noch keine Server eingerichtet.</p>}
      <div className="modal-foot left">
        <button
          onClick={async () => {
            try {
              const r = await b.mcpImportClaude();
              setList(r.status);
              setNote(r.added.length ? `✓ Übernommen: ${r.added.join(', ')}. Schalte ein, was NOVA nutzen darf.` : 'Keine neuen Server in Claude Desktop gefunden.');
              if (r.skipped.length) setNote((n) => `${n ?? ''} Übersprungen (brauchen eigene Einstellungen): ${r.skipped.join(', ')}.`);
            } catch (e) {
              setNote(`✗ ${clean(e)}`);
            }
          }}
        >
          Aus Claude Desktop übernehmen
        </button>
        <button onClick={() => setForm({ name: 'Blender', command: 'uvx', args: 'blender-mcp' })}>Blender-Vorlage</button>
      </div>
      <div className="form-rows">
        <label>
          Name
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </label>
        <label>
          Befehl
          <input placeholder="z. B. uvx, npx, node" value={form.command} onChange={(e) => setForm({ ...form, command: e.target.value })} />
        </label>
        <label>
          Argumente
          <input placeholder="z. B. blender-mcp" value={form.args} onChange={(e) => setForm({ ...form, args: e.target.value })} />
        </label>
      </div>
      <div className="modal-foot left">
        <button disabled={!form.name.trim() || !form.command.trim()} onClick={() => run(() => b.mcpAdd(form.name, form.command, form.args.match(/"[^"]*"|\S+/g)?.map((a) => a.replace(/^"|"$/g, '')) ?? []))}>
          Server hinzufügen
        </button>
      </div>
      {note && <p className={note.startsWith('✗') ? 'error-text' : 'ok-text'}>{note}</p>}
    </>
  );
}
