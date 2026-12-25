import type { Page } from '@playwright/test';
import type { OrbitaBridge } from '../electron/shared/bridge.ts';
import type { CampusResponse, Failure } from '../src/platform/types.ts';
import { demoGet, demoSite, unauthorizedResponse, type DemoProps, type DemoResponse } from '../src/features/campus/engine/testing/site.ts';

/** Среда, 23 декабря 2026, 09:30 в Алматы: идёт онлайн-лекция. */
export const demoNow = new Date('2026-12-23T04:30:00Z');

/** Поддельный кампус за мостом приложения. Живёт только в тесте: страница получает `window.orbita`, как от preload. */
export class FakeCampus {
  site: Record<string, DemoResponse> = demoSite({ now: demoNow });
  signedIn = false;
  failure: Failure | null = null;
  readonly asked: string[] = [];
  readonly opened: string[] = [];

  change(edit: (props: DemoProps) => void): void {
    this.site = demoSite({ now: demoNow }, edit);
  }

  async call(name: string, argument = ''): Promise<unknown> {
    if (name === 'login') this.signedIn = true;
    else if (name === 'logout') this.signedIn = false;
    else if (name === 'open') this.opened.push(argument);
    else {
      this.asked.push(argument);
      return this.get(argument);
    }
    return { ok: true };
  }

  private async get(path: string): Promise<CampusResponse | Failure> {
    if (this.failure) return this.failure;
    return this.signedIn ? demoGet(this.site)(path) : unauthorizedResponse(path);
  }
}

export async function useFakeCampus(page: Page): Promise<FakeCampus> {
  const campus = new FakeCampus();
  await page.clock.setFixedTime(demoNow);
  await page.exposeFunction('demoCampus', (name: string, argument?: string) => campus.call(name, argument));
  await page.addInitScript(() => {
    const call = (name: string, argument?: string) =>
      (window as unknown as { demoCampus: (name: string, argument?: string) => Promise<never> }).demoCampus(name, argument);
    const nothing = () => Promise.resolve();
    const bridge: OrbitaBridge = {
      launcher: { openItem: () => call('open'), openUrl: (url) => call('open', url) },
      secrets: { isPersistent: () => Promise.resolve(false), get: () => Promise.resolve(null), set: nothing, delete: nothing },
      campus: { openLogin: () => call('login'), logout: () => call('logout'), get: (path) => call('get', path) },
      speech: { openTyping: () => Promise.reject(new Error('В тесте нет')) },
      http: { request: () => Promise.resolve({ ok: false, reason: 'offline', message: 'Нет сети.' }), cancel: nothing },
      desktop: {
        widgets: {
          get: () =>
            Promise.resolve({ widgets: [], look: { background: 'app', opacity: 82, clear: null }, wallpaper: 'still', canRestore: false, screens: [], editing: false, blocked: false, hidden: false, shortcut: { keys: '', works: true } }),
          add: () => Promise.resolve({ ok: true }),
          update: () => Promise.resolve({ ok: true }),
          setLook: nothing,
          arrange: () => Promise.resolve({ ok: true }),
          restore: nothing,
          shift: nothing,
          remove: nothing,
          setEditing: nothing,
          setHidden: nothing,
          onChange: () => () => undefined,
        },
        widgetWindow: {
          get: () => Promise.reject(new Error('В тесте нет')),
          drag: nothing,
          resize: () => Promise.resolve({ ok: true }),
          remove: nothing,
          finishEditing: nothing,
          arrange: () => Promise.resolve({ ok: true }),
          restore: nothing,
          focus: nothing,
          type: nothing,
          setHidden: nothing,
          onState: () => () => undefined,
        },
        listInstalled: () => Promise.resolve([]),
        bindInstalled: () => Promise.reject(new Error('В тесте нет')),
        getCloseToTray: () => Promise.resolve(null),
        setCloseToTray: nothing,
        pickProgram: () => Promise.resolve(null),
        listPrograms: () => Promise.resolve([]),
        forgetProgram: nothing,
        getBackground: () => Promise.reject(new Error('В тесте обоев нет')),
        releaseBackground: nothing,
        onBackground: () => () => undefined,
        getAutostart: () => Promise.resolve(false),
        setAutostart: nothing,
      },
      getAppVersion: () => Promise.resolve('0.0.0'),
      openSection: nothing,
      onOpenSection: () => () => undefined,
    };
    window.orbita = bridge;
  });
  return campus;
}
