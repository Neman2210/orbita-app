import { contextBridge, ipcRenderer } from 'electron';
import {
  backgroundEvent,
  sectionEvent,
  widgetsEvent,
  widgetStateEvent,
  type Channel,
  type Channels,
  type OrbitaBridge,
} from './shared/bridge.ts';

const call = <C extends Channel>(channel: C, ...args: Channels[C]['args']) =>
  ipcRenderer.invoke(channel, ...args) as Promise<Channels[C]['result']>;

/** Подписка на сообщения main. Событие Electron странице не отдаём, только данные. */
const subscribe =
  <T>(channel: string) =>
  (listener: (value: T) => void) => {
    const forward = (_event: unknown, value: T) => listener(value);
    ipcRenderer.on(channel, forward);
    return () => void ipcRenderer.off(channel, forward);
  };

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
    get: (path) => call('campus:get', path),
    logout: () => call('campus:logout'),
  },
  http: {
    request: (id, request) => call('http:request', id, request),
    cancel: (id) => call('http:cancel', id),
  },
  speech: { openTyping: () => call('speech:open-typing') },
  desktop: {
    // Чужие каналы main отклоняет сам: окно виджета и главное окно получают один и тот же мост.
    widgets: {
      get: () => call('widgets:get'),
      add: (widget, size, rearrange) => call('widgets:add', widget, size, rearrange),
      update: (id, change) => call('widgets:update', id, change),
      shift: (id, shift) => call('widgets:shift', id, shift),
      remove: (id) => call('widgets:remove', id),
      setLook: (change) => call('widgets:set-look', change),
      arrange: () => call('widgets:arrange'),
      restore: () => call('widgets:restore'),
      setEditing: (editing) => call('widgets:set-editing', editing),
      setHidden: (hidden) => call('widgets:set-hidden', hidden),
      onChange: subscribe(widgetsEvent),
    },
    widgetWindow: {
      get: () => call('widget:get'),
      drag: (shift, done) => call('widget:drag', shift, done),
      resize: (size) => call('widget:resize', size),
      remove: () => call('widget:remove'),
      finishEditing: () => call('widget:finish-editing'),
      arrange: () => call('widget:arrange'),
      restore: () => call('widget:restore'),
      focus: () => call('widget:focus'),
      type: (tile) => call('widget:type', tile),
      setHidden: (hidden) => call('widget-button:set-hidden', hidden),
      onState: subscribe(widgetStateEvent),
    },
    pickProgram: (itemId) => call('launcher:pick-program', itemId),
    listInstalled: () => call('launcher:list-installed'),
    bindInstalled: (itemId, programId) => call('launcher:bind-installed', itemId, programId),
    listPrograms: () => call('launcher:list-programs'),
    forgetProgram: (itemId) => call('launcher:forget-program', itemId),
    getBackground: () => call('background:get'),
    releaseBackground: () => call('background:release'),
    onBackground: subscribe(backgroundEvent),
    getAutostart: () => call('launcher:get-autostart'),
    setAutostart: (enabled) => call('launcher:set-autostart', enabled),
    getCloseToTray: () => call('desktop:get-close-to-tray'),
    setCloseToTray: (enabled) => call('desktop:set-close-to-tray', enabled),
  },
  getAppVersion: () => call('app:version'),
  openSection: (path) => call('app:open-section', path),
  onOpenSection: subscribe(sectionEvent),
};

contextBridge.exposeInMainWorld('orbita', bridge);
