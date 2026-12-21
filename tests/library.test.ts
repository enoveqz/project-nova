import { beforeEach, describe, expect, it } from 'vitest';
import { createNode } from '../src/core/factory';
import { activePage, addNode } from '../src/core/ops';
import { useEditor } from '../src/store/editor';
import { flushAutosave, loadChatMessages, saveChatMessages, useLibrary } from '../src/store/library';

// Browser fallback of platform.library (localStorage) is used under jsdom.
describe('chat library', () => {
  beforeEach(() => {
    localStorage.clear();
    useLibrary.setState({ ready: false, projects: [], chats: [], activeChatId: null });
  });

  it('creates "Allgemein" with one chat on first start', async () => {
    await useLibrary.getState().init();
    const s = useLibrary.getState();
    expect(s.projects.map((p) => p.name)).toEqual(['Allgemein']);
    expect(s.chats).toHaveLength(1);
    expect(s.chats[0].projectId).toBe(s.projects[0].id);
    expect(s.activeChatId).toBe(s.chats[0].id);
  });

  it('keeps one document per chat and restores it on switch', async () => {
    await useLibrary.getState().init();
    const first = useLibrary.getState().activeChatId!;
    useEditor.getState().apply('add', (d) => {
      addNode(activePage(d), createNode('rect', { x: 0, y: 0, width: 10, height: 10 }));
    });
    await flushAutosave();
    const second = await useLibrary.getState().newChat(useLibrary.getState().projects[0].id);
    expect(Object.keys(activePage(useEditor.getState().doc).nodes)).toHaveLength(0);
    await useLibrary.getState().openChat(first);
    expect(Object.keys(activePage(useEditor.getState().doc).nodes)).toHaveLength(1);
    expect(second).not.toBe(first);
  });

  it('stores messages and names the chat after the first user message', async () => {
    await useLibrary.getState().init();
    const id = useLibrary.getState().activeChatId!;
    const text = 'Entwirf eine ruhige Landingpage für ein Architekturbüro in Berlin';
    await saveChatMessages(id, { messages: [{ role: 'user', text }] }, text);
    expect(await loadChatMessages(id)).toEqual({ messages: [{ role: 'user', text }] });
    const title = useLibrary.getState().chats.find((c) => c.id === id)!.title;
    expect(title.startsWith('Entwirf eine ruhige Landingpage')).toBe(true);
    expect(title.length).toBeLessThanOrEqual(41);
  });

  it('moves, deletes and reopens chats; deleting a project removes its chats', async () => {
    await useLibrary.getState().init();
    const lib = useLibrary.getState;
    const a = lib().activeChatId!;
    const pid = await lib().newProject('Kunde X');
    lib().moveChat(a, pid);
    expect(lib().chats.find((c) => c.id === a)!.projectId).toBe(pid);
    await lib().deleteProject(pid);
    expect(lib().chats.some((c) => c.id === a)).toBe(false);
    // The active chat was deleted, so a fresh one is opened.
    expect(lib().chats).toHaveLength(1);
    expect(lib().activeChatId).toBe(lib().chats[0].id);
  });

  it('rejects ids that could escape the library folder', async () => {
    await expect(loadChatMessages('../../etc/passwd')).resolves.toBeNull();
  });
});
