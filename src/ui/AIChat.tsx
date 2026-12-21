import { useEffect, useRef, useState } from 'react';
import { APP_TOOLS, parseActions, runAgent, visibleText, type McpToolRef } from '../ai/agent';
import { activityLabel, isAgentTool, runAgentTool } from '../ai/agentTools';
import { SUBAGENTS, runSubagent } from '../ai/subagents';
import { parseSkill, skillSuggestions } from '../ai/skills';
import { diffDocuments, userChangesNote } from '../ai/diff';
import type { NovaDocument } from '../core/types';
import type { ChatMessage } from '../ai/providers';
import { PROVIDER_DEFAULTS } from '../ai/providers';
import { describeContext, executeActions, type ActionResult } from '../ai/tools';
import { bridge, readAsDataUrl, aiStream, getProfile, getSettings, saveSettings, searchKnowledge, updateProfile, webFetch, webSearch, type AISettings } from '../platform';
import { loadPrefs, migrateMemoryToProfile, remember, updatePrefs } from './prefs';
import { Markdown } from './Markdown';
import { useEditor } from '../store/editor';
import { importImageFile } from './actions';
import { Icon } from './icons';
import { onVoiceChange, playingMessage, speak, speakAndWait, stopSpeaking } from './voice';
import { ListenAborted, listenOnce, NothingHeard, toBase64 } from './listen';
import { loadChatMessages, saveChatMessages, useLibrary } from '../store/library';

interface UiMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  results?: ActionResult[];
  streaming?: boolean;
  error?: boolean;
  attachments?: { name: string; preview?: string }[];
  /** What a subagent is doing right now (shown while it works). */
  activity?: string;
}

const SUGGESTIONS = [
  'Was kannst du alles?',
  'Landingpage für ein Architekturstudio, ruhig und minimal',
  'Logo für „Nova Labs“ als SVG',
  'Farbpalette für eine Wellness-App',
  '3D: Torus auf Sockel, 3 Sekunden drehen lassen',
  'Mach mir einen Mega-Prompt für …',
  '/recherche Was sind die Designtrends 2027?',
];

export function AIChat({ onOpenSettings, docked = false }: { onOpenSettings: () => void; docked?: boolean }) {
  const open = useEditor((s) => s.chatOpen);
  const [pos, setPos] = useState(() => ({ x: Math.max(16, window.innerWidth - 300 - 380 - 16), y: 120 }));
  const [size, setSize] = useState(() => ({ w: 380, h: Math.max(320, Math.min(480, window.innerHeight - 120 - 110)) }));
  const [minimized, setMinimized] = useState(false);
  const [maximized, setMaximized] = useState(false);
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [history, setHistory] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const voiceRef = useRef<AbortController | null>(null);
  const [voice, setVoice] = useState<'off' | 'loading' | 'listening' | 'transcribing' | 'thinking' | 'speaking'>('off');
  const [voiceNote, setVoiceNote] = useState('');
  const [level, setLevel] = useState(0);
  const [settings, setSettings] = useState<AISettings | null>(null);
  const [attachments, setAttachments] = useState<File[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  // Document at the end of the assistant's last turn: the base for "what did the user change?".
  const snapshotRef = useRef<NovaDocument | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Library: each chat keeps its own conversation (loaded on switch, saved after each send).
  const chatId = useLibrary((s) => s.activeChatId);
  const pendingSave = useRef(false);
  useEffect(() => {
    abortRef.current?.abort();
    pendingSave.current = false;
    setMessages([]);
    setHistory([]);
    if (!chatId) return;
    let live = true;
    loadChatMessages<{ messages?: UiMessage[]; history?: ChatMessage[] }>(chatId).then((d) => {
      if (!live || !d) return;
      setMessages(Array.isArray(d.messages) ? d.messages : []);
      setHistory(Array.isArray(d.history) ? d.history : []);
    });
    return () => {
      live = false;
    };
  }, [chatId]);
  useEffect(() => {
    if (busy || !pendingSave.current || !chatId) return;
    pendingSave.current = false;
    const stored = messages.map(({ streaming, attachments, ...m }) => ({ ...m, attachments: attachments?.map((a) => ({ name: a.name })) }));
    saveChatMessages(chatId, { messages: stored, history }, messages.find((m) => m.role === 'user')?.text);
  }, [busy, chatId, messages, history]);

  useEffect(() => {
    getSettings().then(setSettings);
    const onFocus = () => getSettings().then(setSettings);
    window.addEventListener('nova:settings-changed', onFocus);
    return () => window.removeEventListener('nova:settings-changed', onFocus);
  }, []);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [messages]);

  // Keep the window inside the viewport on resize.
  useEffect(() => {
    const fit = () => setPos((p) => ({ x: Math.min(Math.max(8, p.x), window.innerWidth - 120), y: Math.min(Math.max(48, p.y), window.innerHeight - 60) }));
    window.addEventListener('resize', fit);
    fit();
    return () => window.removeEventListener('resize', fit);
  }, []);

  if (!open) return null;

  const startDrag = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('button,select,input')) return;
    e.preventDefault();
    const sx = e.clientX - pos.x;
    const sy = e.clientY - pos.y;
    const move = (ev: PointerEvent) => setPos({ x: Math.min(Math.max(0, ev.clientX - sx), window.innerWidth - 120), y: Math.min(Math.max(40, ev.clientY - sy), window.innerHeight - 48) });
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const startResize = (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const sx = e.clientX,
      sy = e.clientY,
      w0 = size.w,
      h0 = size.h;
    const move = (ev: PointerEvent) => setSize({ w: Math.max(320, w0 + ev.clientX - sx), h: Math.max(280, h0 + ev.clientY - sy) });
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const startDockResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const sx = e.clientX;
    const w0 = loadPrefs().chatWidth ?? 400;
    const move = (ev: PointerEvent) => updatePrefs({ chatWidth: w0 + ev.clientX - sx });
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const providerLabel = settings ? `${PROVIDER_DEFAULTS[settings.active].label.split(' (')[0]} · ${settings.providers[settings.active].model}` : '…';

  // History length before each user message, so "regenerate"/"edit" can rewind.
  const marks = useRef<Record<string, number>>({});

  const send = async (text: string, rewind?: { history: ChatMessage[] }): Promise<string> => {
    const req = text.trim();
    if (!req || busyRef.current) return '';
    busyRef.current = true;
    const baseHistory = rewind?.history ?? history;
    let finalText = '';
    setInput('');
    const files = attachments;
    setAttachments([]);
    const s = useEditor.getState();
    // Status quo: the user's own edits since the last answer (before attachments are placed).
    const userChanges = userChangesNote(diffDocuments(snapshotRef.current, s.doc));

    // Image attachments are placed on the canvas so the assistant can lay them out.
    const attachNotes: string[] = [];
    const attachUi: UiMessage['attachments'] = [];
    for (const f of files) {
      if (f.type.startsWith('image/') || f.name.endsWith('.svg')) {
        const before = new Set(Object.keys(s.doc.pages.find((p) => p.id === s.doc.activePageId)!.nodes));
        await importImageFile(f);
        const page = useEditor.getState().doc.pages.find((p) => p.id === useEditor.getState().doc.activePageId)!;
        const added = Object.keys(page.nodes).filter((k) => !before.has(k));
        attachNotes.push(`Der Nutzer hat "${f.name}" angehängt; es liegt als Objekt ${added.join(', ')} auf der Leinwand.`);
        attachUi.push({ name: f.name, preview: f.type.startsWith('image/') ? await readAsDataUrl(f) : undefined });
      } else if (f.type.startsWith('text/') || /\.(txt|md|json|csv|svg)$/i.test(f.name)) {
        const content = (await f.text()).slice(0, 20000);
        attachNotes.push(`Angehängte Datei "${f.name}":\n${content}`);
        attachUi.push({ name: f.name });
      }
    }
    const fullReq = attachNotes.length ? `${req}\n\n${attachNotes.join('\n\n')}` : req;

    const userMsg: UiMessage = { id: crypto.randomUUID(), role: 'user', text: req, attachments: attachUi };
    marks.current[userMsg.id] = baseHistory.length;
    const asstId = crypto.randomUUID();
    setMessages((m) => [...m, userMsg, { id: asstId, role: 'assistant', text: '', streaming: true }]);
    setBusy(true);
    pendingSave.current = true;
    const ac = new AbortController();
    abortRef.current = ac;
    const model = settings ? settings.providers[settings.active].model : '';
    let roundIds: Record<number, string> = { 0: asstId };

    try {
      // Skills ("/recherche …", "/kritik", …) go straight to one specialist agent.
      const skillCall = files.length ? null : parseSkill(req);
      if (skillCall) {
        const { skill, input } = skillCall;
        const { profile } = await getProfile();
        const showActivity = (activity?: string) => setMessages((m) => m.map((x) => (x.id === asstId ? { ...x, activity } : x)));
        showActivity(`${skill.label} läuft …`);
        const baseDeps = { webEnabled: profile.tools.web, webSearch, webFetch, updateProfile, searchKnowledge: (q: string) => searchKnowledge(q, 4, 3000) };
        const st = useEditor.getState();
        const answer = await runSubagent(
          skill.agent,
          skill.task(input),
          {
            transport: { stream: aiStream },
            runTool: (t) => runAgentTool(t, baseDeps),
            webEnabled: profile.tools.web,
            onActivity: showActivity,
            context: skill.withCanvas ? describeContext(st.doc, st.selection) : undefined,
          },
          ac.signal,
          skill.rounds,
        );
        finalText = answer || 'Dazu habe ich nichts Brauchbares gefunden.';
        setMessages((m) => m.map((x) => (x.id === asstId ? { ...x, text: finalText, activity: undefined, streaming: false } : x)));
        setHistory([...baseHistory, { role: 'user' as const, content: req }, { role: 'assistant' as const, content: finalText }].slice(-20));
        return finalText;
      }
      const newHistory = await runAgent(
        { stream: aiStream },
        baseHistory,
        fullReq,
        {
          context: () => {
            const st = useEditor.getState();
            const el = document.querySelector('.canvas-root') as HTMLElement | null;
            const vp = st.viewport;
            const visible = el ? { x: -vp.x / vp.zoom, y: -vp.y / vp.zoom, width: el.clientWidth / vp.zoom, height: el.clientHeight / vp.zoom } : undefined;
            return describeContext(st.doc, st.selection, visible);
          },
          execute: async (all) => {
            const extra: ActionResult[] = [];
            // Agent tools: internet (read-only) and the self-improving profile.
            const { profile } = await getProfile();
            const activityId = Object.values(roundIds).at(-1) ?? asstId;
            const showActivity = (activity?: string) => setMessages((m) => m.map((x) => (x.id === activityId ? { ...x, activity } : x)));
            const baseDeps = { webEnabled: profile.tools.web, webSearch, webFetch, updateProfile, searchKnowledge: (q: string) => searchKnowledge(q, 4, 3000) };
            for (const a of all.filter(isAgentTool)) {
              extra.push(
                await runAgentTool(a, {
                  ...baseDeps,
                  delegate: async (agent, task) => {
                    showActivity(`${SUBAGENTS[agent].label}-Agent arbeitet …`);
                    try {
                      return await runSubagent(agent, task, { transport: { stream: aiStream }, runTool: (t) => runAgentTool(t, baseDeps), webEnabled: profile.tools.web, onActivity: showActivity }, ac.signal);
                    } finally {
                      showActivity(undefined);
                    }
                  },
                }),
              );
            }
            // App tools: NOVA adapts its own look and memory.
            for (const a of all.filter((x) => (APP_TOOLS as readonly string[]).includes(x.tool))) {
              if (a.tool === 'remember' && typeof a.args?.note === 'string') {
                const added = await remember(a.args.note).catch(() => false);
                extra.push({ tool: a.tool, ok: true, message: added ? 'gemerkt' : 'war schon gemerkt' });
              } else if (a.tool === 'set_ui') {
                const changed = updatePrefs(a.args ?? {});
                extra.push({ tool: a.tool, ok: changed.length > 0, message: changed.length ? changed.join(', ') : 'keine gültigen Werte' });
              } else extra.push({ tool: a.tool, ok: false, message: 'ungültige Argumente' });
            }
            // MCP tools run in the main process; the user approves each call there.
            for (const a of all.filter((x) => x.tool.startsWith('mcp.'))) {
              const [, server, ...rest] = a.tool.split('.');
              const tool = rest.join('.');
              try {
                const b = bridge();
                if (!b) throw new Error('MCP gibt es nur in der Desktop-App.');
                const out = await b.mcpCall(server, tool, a.args ?? {});
                extra.push({ tool: a.tool, ok: true, message: 'ok', output: out });
              } catch (e: any) {
                extra.push({ tool: a.tool, ok: false, message: String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '') });
              }
            }
            const actions = all.filter((x) => !x.tool.startsWith('mcp.') && !isAgentTool(x) && !(APP_TOOLS as readonly string[]).includes(x.tool));
            if (!actions.length) return extra;
            const st = useEditor.getState();
            let outcome: ReturnType<typeof executeActions> | null = null;
            st.apply(`KI: ${req.slice(0, 40)}`, (d) => {
              outcome = executeActions(d, actions, { prompt: req.slice(0, 500), model });
            });
            const o = outcome as ReturnType<typeof executeActions> | null;
            if (!o) return [];
            // Chat-first: the studio opens by itself as soon as something is built.
            if (loadPrefs().canvasOpen !== true && (o.createdIds.length || o.created3dIds.length || o.results.some((r) => r.ok))) updatePrefs({ canvasOpen: true });
            if (o.select) st.setSelection(o.select);
            else if (o.createdIds.length) st.setSelection(o.createdIds.filter((id) => !useEditor.getState().doc.pages.some((p) => p.nodes[id]?.parentId && o.createdIds.includes(p.nodes[id].parentId!))));
            if (o.created3dIds.length && !o.createdIds.length) {
              st.setMode('3d');
              st.setSelection3d(o.created3dIds);
            }
            return [...o.results, ...extra];
          },
          onAssistantText: (text, round) => {
            if (!roundIds[round]) {
              roundIds = { ...roundIds, [round]: crypto.randomUUID() };
              setMessages((m) => [...m, { id: roundIds[round], role: 'assistant', text: '', streaming: true }]);
            }
            const id = roundIds[round];
            setMessages((m) => m.map((x) => (x.id === id ? { ...x, text } : x)));
          },
          refreshExtras: promptExtras,
          onResults: (results, round) => {
            const id = roundIds[round];
            setMessages((m) => m.map((x) => (x.id === id ? { ...x, results, streaming: false } : x)));
          },
        },
        ac.signal,
        6,
        { ...(await promptExtras()), userChanges, knowledge: await searchKnowledge(req) },
      );
      setHistory(newHistory.slice(-20));
      const last = [...newHistory].reverse().find((h) => h.role === 'assistant');
      finalText = last ? visibleText(last.content) : '';
      if (loadPrefs().voiceAuto && !voiceRef.current) {
        const said = finalText;
        const lastId = Object.values(roundIds).at(-1) ?? asstId;
        if (said) speak(said, lastId).catch(() => undefined);
      }
      if (document.hidden || !document.hasFocus()) window.nova?.notify('NOVA', 'Der KI-Assistent ist fertig.');
    } catch (e: any) {
      if (!ac.signal.aborted) {
        const msg = e?.message ?? String(e);
        setMessages((m) => [...m, { id: crypto.randomUUID(), role: 'system', text: msg.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), error: true }]);
      }
    } finally {
      setMessages((m) => m.map((x) => (x.streaming ? { ...x, streaming: false } : x)));
      snapshotRef.current = useEditor.getState().doc;
      setBusy(false);
      busyRef.current = false;
      abortRef.current = null;
    }
    return finalText;
  };

  /** Drops a user message and everything after it, then sends `text` again. */
  const resend = (userId: string, text: string) => {
    if (busyRef.current) return;
    const idx = messages.findIndex((x) => x.id === userId);
    if (idx < 0) return;
    const mark = marks.current[userId];
    setMessages(messages.slice(0, idx));
    send(text, { history: mark != null ? history.slice(0, mark) : history });
  };
  const lastUserId = [...messages].reverse().find((x) => x.role === 'user')?.id;
  const lastAssistantId = [...messages].reverse().find((x) => x.role !== 'user')?.id;

  // ---------- Voice mode: listen → transcribe → answer → speak → listen again ----------
  const stopVoice = () => {
    voiceRef.current?.abort();
    voiceRef.current = null;
    stopSpeaking();
    setVoice('off');
    setLevel(0);
  };

  const ensureSpeechModel = async (): Promise<boolean> => {
    const b = bridge();
    if (!b?.sttStatus) {
      useEditor.getState().notify('Der Sprachmodus geht nur in der Desktop-App.', 'error');
      return false;
    }
    const st = await b.sttStatus();
    if (!st.cli) {
      useEditor.getState().notify('Die Spracherkennung fehlt in dieser NOVA-Version.', 'error');
      return false;
    }
    if (st.ready) return true;
    const mb = Math.round(st.available.small.bytes / 1e6);
    if (!window.confirm(`Für den Sprachmodus lädt NOVA einmalig ein Spracherkennungs-Modell (Whisper small, ca. ${mb} MB) von Hugging Face. Danach läuft die Erkennung komplett offline auf deinem PC.\nJetzt herunterladen?`)) return false;
    const reqId = crypto.randomUUID();
    const off = b.onSttProgress((id, p) => id === reqId && setVoiceNote(p.progress != null ? `${p.status} … ${Math.round(p.progress * 100)} %` : p.status));
    try {
      setVoice('loading');
      await b.sttInstallModel(reqId, 'small');
      return true;
    } catch (e: any) {
      useEditor.getState().notify(String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 'error');
      return false;
    } finally {
      off();
      setVoiceNote('');
    }
  };

  const startVoice = async () => {
    if (voiceRef.current) return stopVoice();
    const ac = new AbortController();
    voiceRef.current = ac;
    if (!(await ensureSpeechModel()) || ac.signal.aborted) {
      if (voiceRef.current === ac) stopVoice();
      return;
    }
    const b = bridge()!;
    while (!ac.signal.aborted) {
      try {
        setVoice('listening');
        const wav = await listenOnce({ signal: ac.signal, maxWaitMs: 60000, onLevel: (l) => setLevel(l) });
        setLevel(0);
        setVoice('transcribing');
        const said = (await b.sttTranscribe(toBase64(wav), 'de')).trim();
        if (ac.signal.aborted) break;
        if (!said || said.length < 2) continue;
        setVoice('thinking');
        const answer = await send(said);
        if (ac.signal.aborted) break;
        if (answer) {
          setVoice('speaking');
          await speakAndWait(answer, `voice-${Date.now()}`).catch(() => undefined);
        }
      } catch (e: any) {
        if (ac.signal.aborted || e instanceof ListenAborted) break;
        if (e instanceof NothingHeard) continue;
        useEditor.getState().notify(String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 'error');
        break;
      }
    }
    if (voiceRef.current === ac) stopVoice();
  };
  useEffect(() => () => voiceRef.current?.abort(), []);
  const voiceLabel = { off: '', loading: voiceNote || 'Wird eingerichtet …', listening: 'Ich höre zu …', transcribing: 'Verstehe …', thinking: 'Denke nach …', speaking: 'Spreche …' }[voice];

  const style: React.CSSProperties = docked
    ? {}
    : maximized
    ? { left: 24, top: 64, width: window.innerWidth - 48, height: window.innerHeight - 88 }
    : { left: pos.x, top: pos.y, width: size.w, height: minimized ? 'auto' : size.h };

  return (
    <div className={`ai-chat ${docked ? 'docked' : 'glass'} ${minimized && !docked ? 'min' : ''}`} style={style} role="dialog" aria-label="KI-Assistent" onKeyDown={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
      <div className="ai-head" onPointerDown={docked ? undefined : startDrag} onDoubleClick={docked ? undefined : () => setMaximized((m) => !m)}>
        <button className="ai-model" onClick={onOpenSettings} title="Modell wählen" data-busy={busy}>
          {providerLabel} <Icon name="chevronDown" size={11} />
        </button>
        {!docked && (
          <div className="ai-head-actions">
            <button className="icon-btn" onClick={() => { setMinimized(!minimized); setMaximized(false); }} title={minimized ? 'Wiederherstellen' : 'Minimieren'}>
              <Icon name="minimize" size={14} />
            </button>
            <button className="icon-btn" onClick={() => useEditor.getState().toggle('chatOpen')} title="Schließen (Strg+J)">
              <Icon name="close" size={14} />
            </button>
          </div>
        )}
      </div>
      {(docked || !minimized) && (
        <>
          <div className="ai-messages" ref={listRef}>
            {!messages.length && (
              <div className="ai-welcome">
                <h2>Hallo{loadPrefs().memory ? ' wieder' : ''}. Was machen wir?</h2>
                <p>Frag mich alles. Wenn du etwas gestalten willst, baue ich es direkt auf der Leinwand.</p>
                <div className="ai-suggestions">
                  {SUGGESTIONS.map((s) => (
                    <button key={s} onClick={() => send(s)}>{s}</button>
                  ))}
                </div>
              </div>
            )}
            {messages.map((m) => (
              <MessageView
                key={m.id}
                m={m}
                onOpenSettings={onOpenSettings}
                onRegenerate={!busy && m.id === lastAssistantId && lastUserId ? () => resend(lastUserId, messages.find((x) => x.id === lastUserId)!.text) : undefined}
                onEdit={!busy && m.id === lastUserId ? (text) => resend(m.id, text) : undefined}
              />
            ))}
          </div>
          {!!attachments.length && (
            <div className="ai-attachments">
              {attachments.map((f, i) => (
                <span key={i} className="chip">
                  {f.name}
                  <button onClick={() => setAttachments(attachments.filter((_, j) => j !== i))}><Icon name="close" size={10} /></button>
                </span>
              ))}
            </div>
          )}
          {voice !== 'off' && (
            <div className="voice-bar" role="status">
              <span className={`voice-dot ${voice}`} style={{ transform: voice === 'listening' ? `scale(${1 + level * 1.6})` : undefined }} />
              <span>{voiceLabel}</span>
              <button className="link" onClick={stopVoice}>Beenden</button>
            </div>
          )}
          {skillSuggestions(input).length > 0 && (
            <div className="skill-menu" role="listbox" aria-label="Skills">
              {skillSuggestions(input).map((sk) => (
                <button key={sk.command} type="button" role="option" aria-selected={false} onClick={() => setInput(`/${sk.command} `)}>
                  <code>/{sk.command}</code> {sk.label} <span>{sk.hint}</span>
                </button>
              ))}
            </div>
          )}
          <form
            className="ai-input"
            onSubmit={(e) => {
              e.preventDefault();
              send(input);
            }}
          >
            <label className="icon-btn" title="Datei anhängen (Bilder, SVG, Text)">
              <Icon name="attach" size={15} />
              <input type="file" multiple hidden accept="image/*,.svg,.txt,.md,.json,.csv" onChange={(e) => setAttachments([...attachments, ...Array.from(e.target.files ?? [])])} />
            </label>
            <textarea
              value={input}
              placeholder={useEditor.getState().selection.length ? 'Was soll mit der Auswahl passieren?' : 'Frag etwas oder beschreib, was du gestalten willst'}
              rows={2}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                const sugg = skillSuggestions(input);
                if (sugg.length && (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && !sugg.some((k) => `/${k.command}` === input.trim())))) {
                  e.preventDefault();
                  setInput(`/${sugg[0].command} `);
                } else if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  send(input);
                }
              }}
            />
            <button
              type="button"
              className={`icon-btn voice-btn ${voice !== 'off' ? 'on' : ''}`}
              onClick={startVoice}
              title={voice !== 'off' ? 'Sprachmodus beenden' : 'Sprachmodus: mit NOVA reden'}
              aria-label={voice !== 'off' ? 'Sprachmodus beenden' : 'Sprachmodus starten'}
              style={voice === 'listening' ? ({ '--lvl': String(level) } as React.CSSProperties) : undefined}
            >
              <Icon name="mic" size={15} />
            </button>
            {busy ? (
              <button type="button" className="send-btn stop" onClick={() => abortRef.current?.abort()} title="Stoppen">
                <Icon name="stop" size={14} />
              </button>
            ) : (
              <button type="submit" className="send-btn" disabled={!input.trim()} title="Senden (Enter)">
                <Icon name="send" size={15} />
              </button>
            )}
          </form>
          {docked ? <div className="ai-dock-resize" onPointerDown={startDockResize} /> : <div className="ai-resize" onPointerDown={startResize} />}
        </>
      )}
    </div>
  );
}

/** Agent profile and tools of connected MCP servers, for the system prompt. */
async function promptExtras() {
  await migrateMemoryToProfile().catch(() => undefined);
  const { profile } = await getProfile();
  let mcpTools: McpToolRef[] = [];
  try {
    const st = (await bridge()?.mcpStatus()) ?? [];
    mcpTools = st.filter((x) => x.status === 'connected').flatMap((x) => x.tools.slice(0, 40).map((t) => ({ server: x.name, ...t })));
  } catch {
    /* no MCP */
  }
  return { mcpTools, profile };
}

function MessageView({ m, onOpenSettings, onRegenerate, onEdit }: { m: UiMessage; onOpenSettings: () => void; onRegenerate?: () => void; onEdit?: (text: string) => void }) {
  const [editing, setEditing] = useState<string | null>(null);
  const copy = (t: string) => navigator.clipboard.writeText(t).then(() => useEditor.getState().notify('Kopiert'), () => undefined);
  const [showResults, setShowResults] = useState(false);
  if (m.role === 'system')
    return (
      <div className="msg system error">
        <Icon name="alert" size={14} />
        <div>
          <p>{m.text}</p>
          <button className="link" onClick={onOpenSettings}>KI-Einstellungen öffnen</button>
          {onRegenerate && <button className="link" onClick={onRegenerate}>Nochmal versuchen</button>}
        </div>
      </div>
    );
  if (m.role === 'user')
    return (
      <div className="msg user">
        {m.attachments?.map((a) => (a.preview ? <img key={a.name} src={a.preview} alt={a.name} className="msg-thumb" /> : <span key={a.name} className="chip">{a.name}</span>))}
        {editing != null ? (
          <form
            className="msg-edit"
            onSubmit={(e) => {
              e.preventDefault();
              if (editing.trim()) onEdit?.(editing);
              setEditing(null);
            }}
          >
            <textarea autoFocus value={editing} rows={3} onChange={(e) => setEditing(e.target.value)} onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              } else if (e.key === 'Escape') setEditing(null);
            }} />
            <div className="msg-edit-actions">
              <button type="button" className="link" onClick={() => setEditing(null)}>Abbrechen</button>
              <button type="submit" className="primary">Senden</button>
            </div>
          </form>
        ) : (
          <p>{m.text}</p>
        )}
        {editing == null && (
          <div className="msg-tools">
            <button className="icon-btn small" title="Kopieren" aria-label="Nachricht kopieren" onClick={() => copy(m.text)}><Icon name="copy" size={13} /></button>
            {onEdit && <button className="icon-btn small" title="Bearbeiten und neu senden" aria-label="Nachricht bearbeiten" onClick={() => setEditing(m.text)}><Icon name="edit" size={13} /></button>}
          </div>
        )}
      </div>
    );
  const text = visibleText(m.text);
  const [speaking, setSpeaking] = useState(playingMessage() === m.id);
  useEffect(() => onVoiceChange((id) => setSpeaking(id === m.id)), [m.id]);
  const planning = m.streaming && /```(nova|json)/.test(m.text);
  // Compact activity line: "Sucht im Web …", "Liest … ", or the default planning label.
  const activity = planning ? [...new Set(parseActions(m.text).actions.map(activityLabel))].join(' · ') || 'Plant Änderungen am Projekt …' : '';
  const docResults = m.results?.some((r) => !isAgentTool(r) && !r.tool.startsWith('mcp.') && !(APP_TOOLS as readonly string[]).includes(r.tool));
  const ok = m.results?.filter((r) => r.ok).length ?? 0;
  const failed = m.results?.filter((r) => !r.ok).length ?? 0;
  return (
    <div className="msg assistant">
      {text ? <Markdown text={text} /> : m.streaming ? <p className="typing"><span /><span /><span /></p> : null}
      {text && !m.streaming && (
        <div className="msg-tools">
          <button
            className={`icon-btn small ${speaking ? 'on' : ''}`}
            title={speaking ? 'Vorlesen stoppen' : 'Vorlesen'}
            aria-label={speaking ? 'Vorlesen stoppen' : 'Vorlesen'}
            onClick={() => (speaking ? stopSpeaking() : speak(text, m.id).catch((e) => useEditor.getState().notify(String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 'error')))}
          >
            <Icon name={speaking ? 'stop' : 'speaker'} size={14} />
          </button>
          <button className="icon-btn small" title="Kopieren" aria-label="Antwort kopieren" onClick={() => copy(text)}><Icon name="copy" size={14} /></button>
          {onRegenerate && <button className="icon-btn small" title="Neu antworten" aria-label="Neu antworten" onClick={onRegenerate}><Icon name="retry" size={14} /></button>}
        </div>
      )}
      {m.activity && (
        <div className="agent-activity">
          <span className="spinner" /> {m.activity}
        </div>
      )}
      {planning && (
        <div className="agent-activity">
          <span className="spinner" /> {activity}
        </div>
      )}
      {m.results && m.results.length > 0 && (
        <div className={`agent-activity done ${failed ? 'warn' : ''}`}>
          <button className="link" onClick={() => setShowResults(!showResults)}>
            <Icon name={failed ? 'alert' : 'check'} size={13} />{' '}
            {docResults
              ? `${ok} Aktion${ok === 1 ? '' : 'en'} ausgeführt${failed ? `, ${failed} fehlgeschlagen` : ''} · Strg+Z macht alles rückgängig`
              : m.results.map((r) => r.message).join(' · ').slice(0, 140)}
          </button>
          {showResults && (
            <ul className="results">
              {m.results.map((r, i) => (
                <li key={i} className={r.ok ? 'ok' : 'fail'}>
                  <code>{r.tool}</code> {r.message !== 'ok' && r.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
