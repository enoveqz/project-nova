import { useEffect, useState, type ReactNode } from 'react';
import { PROVIDER_DEFAULTS, RECOMMENDED_LOCAL_MODELS, type ModelInfo, type ProviderKind } from '../ai/providers';
import { aiListModels, aiPull, getSettings, hardwareInfo, isElectron, saveSettings, type AISettings, type HardwareInfo } from '../platform';
import { useEditor } from '../store/editor';
import { exportAs, type ExportFormat } from './actions';
import { Icon } from './icons';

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
    const r = await saveSettings(withKeys);
    setS(isElectron() ? r : withKeys);
    setKeyInput({});
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
    window.dispatchEvent(new Event('nova:settings-changed'));
  };

  const setProv = (patch: Partial<AISettings['providers'][ProviderKind]>) => setS({ ...s, providers: { ...s.providers, [kind]: { ...p, ...patch } } });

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
        </div>

        <div>
          <div className="section-title">Hardware</div>
          {hw ? (
            <div className="hw">
              <div className="kv"><span>System</span><b>{hw.platform} {hw.arch !== '?' ? hw.arch : ''}</b></div>
              <div className="kv"><span>CPU</span><b>{hw.cpus} Kerne {hw.cpuModel && `· ${hw.cpuModel}`}</b></div>
              <div className="kv"><span>Arbeitsspeicher</span><b>{hw.totalMemGb ? `${hw.totalMemGb} GB` : 'unbekannt'}</b></div>
              <div className="kv"><span>GPU</span><b>{hw.gpu ?? 'unbekannt'}</b></div>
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
                        <b>{m.label}</b> <code>{m.id}</code>
                        <p className="muted small">{m.note} Download ca. {m.download} · ab {m.minRamGb} GB RAM{tooBig ? ' · ⚠ mehr RAM empfohlen' : ''}</p>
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
