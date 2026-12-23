import { contextBridge, ipcRenderer } from 'electron';
import type { Channel, Channels, OrbitaBridge } from './shared/bridge.ts';

const call = <C extends Channel>(channel: C, ...args: Channels[C]['args']) =>
  ipcRenderer.invoke(channel, ...args) as Promise<Channels[C]['result']>;

// Каждая функция перечислена явно: сам ipcRenderer страница не получает.
const bridge: OrbitaBridge = {
  launcher: {
    openItem: (id) => call('launcher:open-item', id),
    openUrl: (url) => call('launcher:open-url', url),
  },
  secrets: {
    isPersistent: () => call('secrets:is-persistent'),
    get: (key) => call('secrets:get', key),
    set: (key, value) => call('secrets:set', key, value),
    delete: (key) => call('secrets:delete', key),
  },
  campus: {
    openLogin: () => call('campus:open-login'),
    fetchPage: (path) => call('campus:fetch-page', path),
    logout: () => call('campus:logout'),
  },
  desktop: {
    pickProgram: (itemId) => call('launcher:pick-program', itemId),
    listPrograms: () => call('launcher:list-programs'),
    forgetProgram: (itemId) => call('launcher:forget-program', itemId),
    getAutostart: () => call('launcher:get-autostart'),
    setAutostart: (enabled) => call('launcher:set-autostart', enabled),
  },
  getAppVersion: () => call('app:version'),
};

contextBridge.exposeInMainWorld('orbita', bridge);
