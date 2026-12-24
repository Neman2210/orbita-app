import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import config from '../../../capacitor.config';
import { problemCodes } from './messages';

/** Mac нет, поэтому то, что обычно ловит Xcode, проверяется здесь по самим файлам проекта. */
const read = (path: string) => readFileSync(path, 'utf8');
const app = 'ios/App';

type Plist = string | boolean | Plist[] | { [key: string]: Plist };

function plist(path: string): Record<string, Plist> {
  const document = new DOMParser().parseFromString(read(path), 'application/xml');
  expect(document.querySelector('parsererror'), path).toBeNull();
  const convert = (node: Element): Plist => {
    const children = [...node.children];
    if (node.tagName === 'dict') {
      const pairs = children.flatMap((child, index) => {
        const value = children[index + 1];
        return index % 2 === 0 && value ? [[child.textContent ?? '', convert(value)] as const] : [];
      });
      expect(children.length, path).toBe(pairs.length * 2);
      return Object.fromEntries(pairs);
    }
    if (node.tagName === 'array') return children.map(convert);
    if (node.tagName === 'true' || node.tagName === 'false') return node.tagName === 'true';
    return node.textContent ?? '';
  };
  const root = document.documentElement.firstElementChild;
  return root ? (convert(root) as Record<string, Plist>) : {};
}

type Old = string | Old[] | { [key: string]: Old };
type OldObject = Record<string, Old>;

/** Формат project.pbxproj: `{ ключ = значение; }`, `( a, b, )`, строки и комментарии. */
function pbxproj(text: string): OldObject {
  const tokens = text.match(/"(?:\\.|[^"\\])*"|\/\*[\s\S]*?\*\/|\/\/[^\n]*|[{}()=;,]|[^\s{}()=;,"]+/g) ?? [];
  const clean = tokens.filter((token) => !token.startsWith('/*') && !token.startsWith('//'));
  let position = 0;
  const next = () => clean[position++] ?? '';
  const take = (expected: string) => {
    const token = next();
    if (token !== expected) throw new Error(`Ждали ${expected}, а там ${token}, знак ${position}`);
  };
  const value = (): Old => {
    const token = next();
    if (token === '{') {
      const object: OldObject = {};
      while (clean[position] !== '}') {
        const key = next();
        if (key in object) throw new Error(`Повтор ${key}`);
        take('=');
        object[key] = value();
        take(';');
      }
      next();
      return object;
    }
    if (token === '(') {
      const list: Old[] = [];
      while (clean[position] !== ')') {
        list.push(value());
        take(',');
      }
      next();
      return list;
    }
    return token.startsWith('"') ? token.slice(1, -1).replace(/\\(.)/g, '$1') : token;
  };
  const root = value() as OldObject;
  expect(position).toBe(clean.length);
  return root;
}

const project = pbxproj(read(`${app}/App.xcodeproj/project.pbxproj`));
const objects = project.objects as Record<string, OldObject>;
const ofKind = (isa: string) => Object.entries(objects).filter(([, object]) => object.isa === isa);

it('проект Xcode: все ссылки ведут на существующие объекты', () => {
  const lost = Object.entries(objects).flatMap(([id, object]) =>
    Object.values(object)
      .flat()
      .filter((item): item is string => typeof item === 'string' && /^[0-9A-F]{24}$/.test(item) && !(item in objects))
      .map((item) => `${id} -> ${item}`),
  );
  expect(lost).toEqual([]);
  expect(project.rootObject).toBe(ofKind('PBXProject')[0]?.[0]);
});

it('проект Xcode: файлы лежат на месте и ни один свой Swift не забыт', () => {
  const files = new Map<string, string>();
  const walk = (id: string, folder: string) => {
    const object = objects[id] ?? {};
    const path = typeof object.path === 'string' ? `${folder}/${object.path}` : folder;
    if (object.isa === 'PBXGroup') (object.children as string[]).forEach((child) => walk(child, path));
    else if (object.sourceTree === '<group>') files.set(id, path);
  };
  walk((objects[project.rootObject as string] ?? {}).mainGroup as string, app);
  // Эти три кладёт `cap sync`, в репозитории их нет.
  const generated = [`${app}/App/public`, `${app}/App/capacitor.config.json`, `${app}/App/config.xml`];
  expect([...files.values()].filter((path) => !generated.includes(path) && !existsSync(path))).toEqual([]);

  const compiled = (target: string) => {
    const phases = (ofKind('PBXNativeTarget').find(([, { name }]) => name === target)?.[1].buildPhases ?? []) as string[];
    return phases
      .map((id) => objects[id] ?? {})
      .filter(({ isa }) => isa === 'PBXSourcesBuildPhase')
      .flatMap(({ files: list }) => list as string[])
      .map((id) => files.get(objects[id]?.fileRef as string))
      .sort();
  };
  const swift = (folder: string) =>
    readdirSync(`${app}/${folder}`).filter((name) => name.endsWith('.swift')).map((name) => `${app}/${folder}/${name}`);
  expect(compiled('App')).toEqual([...swift('App'), ...swift('App/Orbita'), ...swift('Rules/Sources/Rules')].sort());
  expect(compiled('OrbitaProbe')).toEqual([`${app}/App/Orbita/AppGroup.swift`, `${app}/Probe/ProbeWidget.swift`]);
});

it('проба App Group не входит в обычную сборку', () => {
  const main = ofKind('PBXNativeTarget').find(([, { name }]) => name === 'App')?.[1];
  expect(main?.dependencies).toEqual([]);
  expect((main?.buildPhases as string[]).map((id) => objects[id]?.isa)).not.toContain('PBXCopyFilesBuildPhase');
  for (const [name, title] of [['App', 'App.app'], ['OrbitaProbe', 'OrbitaProbe.appex']] as const) {
    const scheme = read(`${app}/App.xcodeproj/xcshareddata/xcschemes/${name}.xcscheme`);
    const id = /BlueprintIdentifier = "(\w+)"/.exec(scheme)?.[1] ?? '';
    expect(objects[id]?.name).toBe(name);
    expect(scheme).toContain(`BuildableName = "${title}"`);
  }
});

it('проба включается своей переменной: настройки пакетов SPM из командной строки не меняются', () => {
  const settingsOf = (id: string) => objects[id]?.buildSettings as OldObject;
  const listOf = (target: OldObject) => objects[target.buildConfigurationList as string]?.buildConfigurations as string[];
  const main = ofKind('PBXNativeTarget').find(([, { name }]) => name === 'App')?.[1] ?? {};
  expect(listOf(main).map((id) => settingsOf(id).SWIFT_ACTIVE_COMPILATION_CONDITIONS)).toEqual([
    '$(inherited) $(ORBITA_CONDITIONS)',
    '$(inherited) $(ORBITA_CONDITIONS)',
  ]);
  const reading = ofKind('XCBuildConfiguration').filter(([, object]) => JSON.stringify(object).includes('ORBITA_CONDITIONS'));
  expect(reading.map(([id]) => id)).toEqual(listOf(main));

  const script = read('ios/build-ipa.sh').replace(/^\s*#.*$/gm, '');
  expect(script).toContain('compile App ORBITA_CONDITIONS=ORBITA_PROBE');
  expect(script).not.toMatch(/SWIFT_ACTIVE_COMPILATION_CONDITIONS|OTHER_SWIFT_FLAGS/);
  expect(read(`${app}/App/Orbita/OrbitaPlugin.swift`)).toContain('#if ORBITA_PROBE');
});

it('настройки сборки: iOS 17, только iPhone, id виджета внутри id приложения', () => {
  const settings = ofKind('XCBuildConfiguration').map(([, { buildSettings }]) => buildSettings as OldObject);
  const values = (key: string) => [...new Set(settings.flatMap((item) => (key in item ? [item[key]] : [])))];
  expect(values('IPHONEOS_DEPLOYMENT_TARGET')).toEqual(['17.0']);
  expect(values('TARGETED_DEVICE_FAMILY')).toEqual(['1']);
  expect(values('PRODUCT_BUNDLE_IDENTIFIER')).toEqual([config.appId, `${config.appId}.probe`]);
  expect(read(`${app}/CapApp-SPM/Package.swift`)).toContain('.iOS(.v17)');
  expect(values('INFOPLIST_FILE')).toEqual(['App/Info.plist', 'Probe/Info.plist']);
});

it('Info.plist: русский язык, Telegram, экран запуска из готовых картинок', () => {
  const info = plist(`${app}/App/Info.plist`);
  expect(info).toMatchObject({
    CFBundleDevelopmentRegion: 'ru',
    CFBundleLocalizations: ['ru'],
    CFBundleDisplayName: 'Орбита',
    LSApplicationQueriesSchemes: ['tg'],
    UILaunchScreen: { UIColorName: 'LaunchBackground', UIImageName: 'LaunchLogo' },
    UIUserInterfaceStyle: 'Dark',
  });
  // Обычный http и местная сеть остаются закрыты системой.
  expect(info).not.toHaveProperty('NSAppTransportSecurity');
  const probe = plist(`${app}/Probe/Info.plist`);
  expect(probe.NSExtension).toEqual({ NSExtensionPointIdentifier: 'com.apple.widgetkit-extension' });
  expect(plist(`${app}/Probe/Probe.entitlements`)).toEqual({
    'com.apple.security.application-groups': [`group.${config.appId}`],
  });
});

it('картинки: описания верны, у иконки нет прозрачности', () => {
  const assets = `${app}/App/Assets.xcassets`;
  for (const folder of ['AppIcon.appiconset', 'LaunchLogo.imageset', 'LaunchBackground.colorset']) {
    const { images = [] } = JSON.parse(read(`${assets}/${folder}/Contents.json`)) as { images?: { filename: string }[] };
    for (const { filename } of images) expect(existsSync(`${assets}/${folder}/${filename}`), filename).toBe(true);
  }
  const icon = readFileSync(`${assets}/AppIcon.appiconset/icon.png`);
  // Заголовок PNG: ширина, высота, а байт 25 это вид цвета, 2 значит RGB без альфа-канала.
  expect([icon.readUInt32BE(16), icon.readUInt32BE(20), icon[25]]).toEqual([1024, 1024, 2]);
});

it('Capacitor: без журнала, без своих запросов и cookies, без чужих плагинов', () => {
  expect(config).toMatchObject({
    loggingBehavior: 'none',
    includePlugins: ['@capacitor/app'],
    plugins: { CapacitorHttp: { disabled: true }, CapacitorCookies: { disabled: true } },
  });
  expect(config.server).toBeUndefined();
});

it('Swift: у каждой причины отказа есть русский текст, печати в журнал нет', () => {
  const source = read(`${app}/Rules/Sources/Rules/Problem.swift`);
  const codes = [...source.matchAll(/case (\w+)(?: = "([\w-]+)")?/g)].map(([, name, raw]) => raw ?? name);
  expect(codes.sort()).toEqual([...problemCodes].sort());
  for (const name of readdirSync(`${app}/App/Orbita`)) {
    expect(read(`${app}/App/Orbita/${name}`), name).not.toMatch(/\b(?:print|NSLog|os_log|Logger|CAPLog)\b/);
  }
});

it('плагин: методы Swift и TypeScript совпадают', () => {
  const swift = read(`${app}/App/Orbita/OrbitaPlugin.swift`);
  const listed = [...swift.matchAll(/CAPPluginMethod\(name: "(\w+)"/g)].map(([, name]) => name).sort();
  const written = [...swift.matchAll(/@objc func (\w+)\(_ call: CAPPluginCall\)/g)].map(([, name]) => name).sort();
  const bridge = /interface OrbitaNative \{([\s\S]*?)\n\}/.exec(read('src/platform/ios/native.ts'))?.[1] ?? '';
  const used = [...bridge.matchAll(/^ {2}(\w+): \(/gm)].map(([, name]) => name).sort();
  expect(listed.length).toBeGreaterThan(0);
  expect(written).toEqual(listed);
  expect(used).toEqual(listed);
});

it('workflow: действия закреплены, прав и секретов лишних нет, время ограничено', () => {
  const text = read('.github/workflows/ios.yml');
  const uses = [...text.matchAll(/uses: (\S+)(.*)/g)];
  expect(uses.length).toBeGreaterThan(0);
  for (const [line, action, note] of uses) {
    expect(action, line).toMatch(/^actions\/[\w-]+@[0-9a-f]{40}$/);
    expect(note, line).toMatch(/^ # v\d+\.\d+\.\d+$/);
  }
  expect(text.match(/^permissions:\n {2}contents: read\n\n/m)).not.toBeNull();
  expect(text.match(/permissions:/g)).toHaveLength(1);
  expect(text).not.toMatch(/secrets\.|github\.token|pull_request|schedule:/);
  expect(text).toContain('persist-credentials: false');
  expect(text).toContain("branches: ['ios-build/**']");
  expect(text.match(/runs-on:/g)).toHaveLength(2);
  expect(text.match(/timeout-minutes: (?:15|20)\n/g)).toHaveLength(2);
  // Значения попадают в команды только через переменные окружения.
  for (const [, command] of text.matchAll(/run: (.*)/g)) expect(command).not.toContain('${{');
});
