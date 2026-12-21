// Left sidebar like Claude: projects (folders) → chats. Every chat is its own
// document with its own canvas. Collapses to a slim icon rail.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { LibraryChat } from '../platform';
import { useLibrary } from '../store/library';
import { SIcon } from './shellIcons';

type Menu = { kind: 'chat' | 'project'; id: string; x: number; y: number };
type Editing = { kind: 'chat' | 'project'; id: string } | null;

const byRecent = (a: LibraryChat, b: LibraryChat) => b.updatedAt - a.updatedAt;

export function Sidebar({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  const projects = useLibrary((s) => s.projects);
  const chats = useLibrary((s) => s.chats);
  const activeId = useLibrary((s) => s.activeChatId);
  const lib = useLibrary.getState;
  const [query, setQuery] = useState('');
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const [menu, setMenu] = useState<Menu | null>(null);
  const [editing, setEditing] = useState<Editing>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const activeProjectId = chats.find((c) => c.id === activeId)?.projectId ?? null;
  const q = query.trim().toLowerCase();
  const results = useMemo(() => (q ? chats.filter((c) => c.title.toLowerCase().includes(q) || projects.find((p) => p.id === c.projectId)?.name.toLowerCase().includes(q)).sort(byRecent) : []), [q, chats, projects]);
  const loose = chats.filter((c) => !c.projectId).sort(byRecent);

  useEffect(() => {
    if (!menu) return;
    const close = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(null);
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [menu]);

  const openMenu = (e: React.MouseEvent, kind: Menu['kind'], id: string) => {
    e.preventDefault();
    e.stopPropagation();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setMenu({ kind, id, x: e.type === 'contextmenu' ? e.clientX : r.right - 4, y: e.type === 'contextmenu' ? e.clientY : r.bottom + 4 });
  };

  const newProject = async () => {
    const id = await lib().newProject();
    setEditing({ kind: 'project', id });
  };

  const removeChat = (c: LibraryChat) => {
    if (window.confirm(`Chat „${c.title}“ mit seiner Leinwand löschen? Das lässt sich nicht rückgängig machen.`)) lib().deleteChat(c.id);
  };
  const removeProject = (id: string) => {
    const p = projects.find((x) => x.id === id);
    const n = chats.filter((c) => c.projectId === id).length;
    if (p && window.confirm(`Projekt „${p.name}“${n ? ` und ${n} Chat${n === 1 ? '' : 's'}` : ''} löschen? Das lässt sich nicht rückgängig machen.`)) lib().deleteProject(id);
  };

  const dropProps = (target: string | null) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes('application/x-nova-chat')) return;
      e.preventDefault();
      setDropTarget(target ?? 'none');
    },
    onDragLeave: () => setDropTarget(null),
    onDrop: (e: React.DragEvent) => {
      const id = e.dataTransfer.getData('application/x-nova-chat');
      setDropTarget(null);
      if (id) lib().moveChat(id, target);
    },
  });

  const chatRow = (c: LibraryChat, sub?: string) => (
    <div
      key={c.id}
      className={`sb-row chat ${c.id === activeId ? 'active' : ''}`}
      draggable={editing?.id !== c.id}
      onDragStart={(e) => {
        e.dataTransfer.setData('application/x-nova-chat', c.id);
        e.dataTransfer.effectAllowed = 'move';
      }}
      onClick={() => lib().openChat(c.id)}
      onDoubleClick={() => setEditing({ kind: 'chat', id: c.id })}
      onContextMenu={(e) => openMenu(e, 'chat', c.id)}
      title={c.title}
    >
      {editing?.kind === 'chat' && editing.id === c.id ? (
        <RenameInput value={c.title} onDone={(v) => (v !== null && lib().renameChat(c.id, v), setEditing(null))} />
      ) : (
        <span className="sb-label">
          {c.title}
          {sub && <small>{sub}</small>}
        </span>
      )}
      <button className="sb-more" title="Mehr" aria-label="Chat-Aktionen" onClick={(e) => openMenu(e, 'chat', c.id)}>
        <SIcon name="more" size={15} />
      </button>
    </div>
  );

  if (collapsed)
    return (
      <aside className="sidebar collapsed" aria-label="Seitenleiste">
        <span className="nova-mark" title="NOVA" />
        <button className="round-btn" onClick={onToggle} title="Seitenleiste öffnen">
          <SIcon name="sidebar" />
        </button>
        <button className="round-btn" onClick={() => lib().newChat(activeProjectId)} title="Neuer Chat">
          <SIcon name="compose" />
        </button>
        <button
          className="round-btn"
          onClick={() => {
            onToggle();
            setTimeout(() => searchRef.current?.focus(), 60);
          }}
          title="Chats durchsuchen"
        >
          <SIcon name="search" />
        </button>
      </aside>
    );

  return (
    <aside className="sidebar" aria-label="Seitenleiste">
      <div className="sb-head">
        <span className="nova-mark" />
        <span className="sb-brand">NOVA</span>
        <button className="round-btn" onClick={onToggle} title="Seitenleiste einklappen">
          <SIcon name="sidebar" />
        </button>
      </div>

      <button className="sb-new" onClick={() => lib().newChat(activeProjectId)} title="Neuer Chat (Strg+N)">
        <SIcon name="compose" />
        Neuer Chat
      </button>
      <label className="sb-search">
        <SIcon name="search" size={15} />
        <input ref={searchRef} value={query} placeholder="Suchen" onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setQuery('')} />
      </label>

      <div className="sb-scroll">
        {q ? (
          <>
            <div className="sb-section">
              <span>Treffer</span>
            </div>
            {results.length ? results.map((c) => chatRow(c, projects.find((p) => p.id === c.projectId)?.name)) : <p className="sb-empty">Keine Chats gefunden.</p>}
          </>
        ) : (
          <>
            <div className="sb-section">
              <span>Projekte</span>
              <button className="sb-more show" onClick={newProject} title="Neues Projekt">
                <SIcon name="folderPlus" size={15} />
              </button>
            </div>
            {projects.map((p) => {
              const list = chats.filter((c) => c.projectId === p.id).sort(byRecent);
              const isClosed = closed[p.id];
              return (
                <div key={p.id} className={`sb-project ${dropTarget === p.id ? 'drop' : ''}`} {...dropProps(p.id)}>
                  <div
                    className="sb-row project"
                    onClick={() => setClosed({ ...closed, [p.id]: !isClosed })}
                    onDoubleClick={() => setEditing({ kind: 'project', id: p.id })}
                    onContextMenu={(e) => openMenu(e, 'project', p.id)}
                  >
                    <SIcon name="chevron" size={12} className={`sb-twisty ${isClosed ? '' : 'open'}`} />
                    <SIcon name="folder" size={15} className="sb-folder" />
                    {editing?.kind === 'project' && editing.id === p.id ? (
                      <RenameInput value={p.name} onDone={(v) => (v !== null && lib().renameProject(p.id, v), setEditing(null))} />
                    ) : (
                      <span className="sb-label">{p.name}</span>
                    )}
                    <button
                      className="sb-more"
                      title="Neuer Chat in diesem Projekt"
                      onClick={(e) => {
                        e.stopPropagation();
                        setClosed({ ...closed, [p.id]: false });
                        lib().newChat(p.id);
                      }}
                    >
                      <SIcon name="compose" size={14} />
                    </button>
                    <button className="sb-more" title="Mehr" aria-label="Projekt-Aktionen" onClick={(e) => openMenu(e, 'project', p.id)}>
                      <SIcon name="more" size={15} />
                    </button>
                  </div>
                  {!isClosed && <div className="sb-children">{list.length ? list.map((c) => chatRow(c)) : <p className="sb-empty">Noch keine Chats</p>}</div>}
                </div>
              );
            })}
            {(loose.length > 0 || dropTarget === 'none') && (
              <div className={`sb-loose ${dropTarget === 'none' ? 'drop' : ''}`} {...dropProps(null)}>
                <div className="sb-section">
                  <span>Chats</span>
                </div>
                {loose.map((c) => chatRow(c))}
              </div>
            )}
          </>
        )}
      </div>

      {menu && (
        <>
          <div className="menu-backdrop" onPointerDown={() => setMenu(null)} onContextMenu={(e) => (e.preventDefault(), setMenu(null))} />
          <div className="pop-menu" style={{ left: Math.min(menu.x, window.innerWidth - 230), top: Math.min(menu.y, window.innerHeight - 280) }} role="menu">
            {menu.kind === 'chat' ? (
              <ChatMenu
                chat={chats.find((c) => c.id === menu.id)!}
                projects={projects}
                onRename={() => setEditing({ kind: 'chat', id: menu.id })}
                onMove={(pid) => lib().moveChat(menu.id, pid)}
                onDelete={() => removeChat(chats.find((c) => c.id === menu.id)!)}
                close={() => setMenu(null)}
              />
            ) : (
              <>
                <button role="menuitem" onClick={() => (lib().newChat(menu.id), setMenu(null))}>
                  <SIcon name="compose" size={15} /> Neuer Chat hier
                </button>
                <button role="menuitem" onClick={() => (setEditing({ kind: 'project', id: menu.id }), setMenu(null))}>
                  <SIcon name="edit" size={15} /> Umbenennen
                </button>
                <span className="pop-sep" />
                <button role="menuitem" className="danger" onClick={() => (setMenu(null), removeProject(menu.id))}>
                  <SIcon name="trash" size={15} /> Projekt löschen
                </button>
              </>
            )}
          </div>
        </>
      )}
    </aside>
  );
}

function ChatMenu({ chat, projects, onRename, onMove, onDelete, close }: { chat?: LibraryChat; projects: { id: string; name: string }[]; onRename: () => void; onMove: (projectId: string | null) => void; onDelete: () => void; close: () => void }) {
  if (!chat) return null;
  const targets = [...projects.map((p) => ({ id: p.id as string | null, name: p.name })), { id: null, name: 'Ohne Projekt' }];
  return (
    <>
      <button role="menuitem" onClick={() => (onRename(), close())}>
        <SIcon name="edit" size={15} /> Umbenennen
      </button>
      <span className="pop-label">Verschieben nach</span>
      {targets.map((t) => (
        <button key={t.id ?? 'none'} role="menuitem" disabled={chat.projectId === t.id} onClick={() => (onMove(t.id), close())}>
          <SIcon name={chat.projectId === t.id ? 'check' : 'folder'} size={15} /> {t.name}
        </button>
      ))}
      <span className="pop-sep" />
      <button role="menuitem" className="danger" onClick={() => (close(), onDelete())}>
        <SIcon name="trash" size={15} /> Löschen
      </button>
    </>
  );
}

function RenameInput({ value, onDone }: { value: string; onDone: (v: string | null) => void }) {
  const done = useRef(false);
  const finish = (v: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(v);
  };
  return (
    <input
      className="sb-rename"
      autoFocus
      defaultValue={value}
      onFocus={(e) => e.target.select()}
      onClick={(e) => e.stopPropagation()}
      onBlur={(e) => finish(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') finish((e.target as HTMLInputElement).value);
        if (e.key === 'Escape') finish(null);
      }}
    />
  );
}
