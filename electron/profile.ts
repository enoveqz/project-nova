// Agent profile storage (Electron main process): agent-profile.json plus the
// last 20 versions in profile-history.json. Everything written is validated
// here again, so neither the renderer nor the model can store an invalid profile.

import type { IpcMain } from 'electron';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyPatch, loadProfile, popHistory, pushHistory, validateProfile, type AgentProfile, type ProfileHistoryEntry } from '../src/ai/profile';

export function createProfileStore(dir: () => string) {
  const file = () => join(dir(), 'agent-profile.json');
  const histFile = () => join(dir(), 'profile-history.json');
  const readJson = (f: string) => {
    try {
      return JSON.parse(readFileSync(f, 'utf8'));
    } catch {
      return undefined;
    }
  };
  const writeJson = (f: string, v: unknown) => {
    mkdirSync(dir(), { recursive: true });
    writeFileSync(f + '.tmp', JSON.stringify(v, null, 2));
    renameSync(f + '.tmp', f);
  };
  const read = (): AgentProfile => loadProfile(readJson(file()));
  const history = (): ProfileHistoryEntry[] => {
    const h = readJson(histFile());
    return Array.isArray(h) ? h : [];
  };
  const save = (next: AgentProfile, reason: string) => {
    writeJson(histFile(), pushHistory(history(), read(), reason));
    writeJson(file(), next);
    return next;
  };
  return {
    read,
    history,
    set(value: unknown, reason = 'Einstellungen') {
      const r = validateProfile(value);
      if (!r.ok) throw new Error(`Ungültiges Profil: ${r.error}`);
      return save(r.profile, reason);
    },
    update(patch: unknown, reason = 'Änderung') {
      const r = applyPatch(read(), patch);
      if (!r.ok) throw new Error(`Ungültige Profiländerung: ${r.error}`);
      return save(r.profile, reason);
    },
    undo(): AgentProfile | null {
      const r = popHistory(history());
      if (!r) return null;
      writeJson(file(), r.profile);
      writeJson(histFile(), r.history);
      return r.profile;
    },
  };
}

export type ProfileStore = ReturnType<typeof createProfileStore>;

export function registerProfileIpc(ipcMain: IpcMain, store: ProfileStore) {
  ipcMain.handle('profile:get', async () => ({ profile: store.read(), versions: store.history().length }));
  ipcMain.handle('profile:set', async (_e, profile: unknown, reason?: string) => store.set(profile, String(reason ?? 'Einstellungen')));
  ipcMain.handle('profile:update', async (_e, patch: unknown, reason?: string) => store.update(patch, String(reason ?? 'Änderung')));
  ipcMain.handle('profile:undo', async () => store.undo());
}
