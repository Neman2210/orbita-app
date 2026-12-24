import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import config from '../../../capacitor.config';
import { boardWidget } from './index';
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
  const rules = 'Rules/Sources/Rules';
  // Приложению из правил виджетов нужны только ссылки, виджетам из правил приложения ничего.
  const links = `${app}/${rules}/Widgets/WidgetLink.swift`;
  expect(compiled('App')).toEqual([...swift('App'), ...swift('App/Orbita'), ...swift('Shared'), ...swift(rules), links].sort());
  expect(compiled('OrbitaWidgets')).toEqual([...swift('Widgets'), ...swift('Shared'), ...swift(`${rules}/Widgets`)].sort());
});

const targetNamed = (name: string) => ofKind('PBXNativeTarget').find(([, object]) => object.name === name) ?? ['', {}];
const phaseOf = (target: OldObject, isa: string) =>
  (target.buildPhases as string[]).map((id) => objects[id] ?? {}).filter((phase) => phase.isa === isa);
const filesOf = (phase: OldObject | undefined) =>
  ((phase?.files ?? []) as string[]).map((id) => objects[objects[id]?.fileRef as string] ?? {});

it('виджеты собираются и вкладываются вместе с приложением', () => {
  const [, main] = targetNamed('App');
  const [widgetsId, widgets] = targetNamed('OrbitaWidgets');
  expect((main.dependencies as string[]).map((id) => objects[id]?.target)).toEqual([widgetsId]);
  const proxies = ofKind('PBXContainerItemProxy').map(([, object]) => [object.containerPortal, object.remoteGlobalIDString]);
  expect(proxies).toEqual([[project.rootObject, widgetsId]]);
  // 13 это папка PlugIns: только там система ищет расширения.
  const [embed] = phaseOf(main, 'PBXCopyFilesBuildPhase');
  expect(embed?.dstSubfolderSpec).toBe('13');
  expect(filesOf(embed).map(({ path }) => path)).toEqual(['OrbitaWidgets.appex']);
  expect(widgets.productType).toBe('com.apple.product-type.app-extension');

  const scheme = read(`${app}/App.xcodeproj/xcshareddata/xcschemes/App.xcscheme`);
  expect(objects[/BlueprintIdentifier = "(\w+)"/.exec(scheme)?.[1] ?? '']?.name).toBe('App');
  expect(readdirSync(`${app}/App.xcodeproj/xcshareddata/xcschemes`)).toEqual(['App.xcscheme']);
});

it('виджеты: шрифт приложения вложен вместе с лицензией и назван так, как его ищет Swift', () => {
  const [, widgets] = targetNamed('OrbitaWidgets');
  const [resources] = phaseOf(widgets, 'PBXResourcesBuildPhase');
  const fonts = plist(`${app}/Widgets/Info.plist`).UIAppFonts as string[];
  expect(filesOf(resources).map(({ path }) => path).sort()).toEqual([...fonts, 'OFL.txt'].sort());
  const used = [...read(`${app}/Widgets/Theme.swift`).matchAll(/"(Commissioner-\w+)"/g)].map(([, name]) => `${name}.ttf`);
  expect(used).toEqual(fonts);
  for (const name of fonts) {
    const font = readFileSync(`${app}/Widgets/Fonts/${name}`);
    expect(font.readUInt32BE(0), name).toBe(0x00010000);
    // Имя PostScript в таблице name записано в UTF-16.
    const title = Buffer.from(name.replace('.ttf', ''), 'utf16le').swap16();
    expect(font.includes(title), name).toBe(true);
  }
  expect(read(`${app}/Widgets/Fonts/OFL.txt`)).toBe(read('node_modules/@fontsource-variable/commissioner/LICENSE').replaceAll('\r\n', '\n'));
});

it('виджеты: права App Group не просим, следов пробы нет', () => {
  const sources = [
    'ios/build-ipa.sh', '.github/workflows/ios.yml', `${app}/App.xcodeproj/project.pbxproj`, `${app}/App/Orbita/OrbitaPlugin.swift`,
    `${app}/Shared/SnapshotStore.swift`,
  ];
  for (const path of sources) expect(read(path), path).not.toMatch(/probe|ORBITA_|application-groups|\.entitlements|OTHER_SWIFT_FLAGS/i);
  expect(existsSync(`${app}/Probe`)).toBe(false);
  const store = read(`${app}/Shared/SnapshotStore.swift`);
  expect(store).toContain('kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly');
  expect(store).not.toMatch(/kSecAttrAccessGroup|SecItemDelete/);
});

it('виджеты: галочка пишет отдельную запись, а убирает её приложение только после снимка', () => {
  const [snapshots, marks] = ['SnapshotStore', 'MarkStore'].map((name) => read(`${app}/Shared/${name}.swift`));
  const service = (text = '') => /kSecAttrService: "([^"]+)"/.exec(text)?.[1];
  expect(service(marks)).toBeDefined();
  expect(service(marks)).not.toBe(service(snapshots));
  expect(marks).toContain('kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly');
  // Группу система выбирает сама, данные нескольких записей сразу не просим: такой запрос Apple отклоняет.
  expect(marks).not.toMatch(/kSecAttrAccessGroup|kSecReturnData|SecItemUpdate/);
  const publish = /@objc func widgetsPublish[\s\S]*?\n {4}\}/.exec(read(`${app}/App/Orbita/OrbitaPlugin.swift`))?.[0] ?? '';
  const order = ['SnapshotStore.write', 'MarkStore.remove', 'reloadAllTimelines'].map((name) => publish.indexOf(name));
  expect(order).toEqual([...order].sort((a, b) => a - b));
  expect(order[0]).toBeGreaterThan(0);

  const intent = read(`${app}/Widgets/MarkErrand.swift`);
  expect(intent).toMatch(/struct MarkErrand: AppIntent/);
  // С этими протоколами и свойством система выполнила бы нажатие в приложении.
  expect(intent).not.toMatch(/openAppWhenRun|ForegroundContinuableIntent|LiveActivityIntent|OpenIntent/);
  expect(read('ios/build-ipa.sh')).toContain('MarkErrand');
  // Кнопка внутри ссылки не нажимается: у блоков с галочками общей ссылки нет.
  const board = read(`${app}/Widgets/BoardWidget.swift`);
  expect(/case \.plan, \.top3:([\s\S]*?)default:/.exec(board)?.[1]).not.toContain('Link(');
});

it('виджеты: у каждой настройки свой набор значений, и правила его понимают', () => {
  const options = read(`${app}/Widgets/Options.swift`);
  const rules = ['WidgetReader', 'WidgetLink', 'Board'].map((name) => read(`${app}/Rules/Sources/Rules/Widgets/${name}.swift`)).join('\n');
  const casesOf = (text: string, name: string) =>
    new RegExp(`enum ${name}: String[^{]*\\{\\s*case ([\\w, ]+)`).exec(text)?.[1]?.split(', ');
  for (const [option, rule] of [
    ['ScheduleOption', 'ScheduleDay'], ['PlanOption', 'PlanChoice'], ['DeadlineOption', 'DeadlineChoice'], ['LaunchOption', 'Launch'],
    ['BoardOption', 'BoardSlot'],
  ] as const) {
    expect(casesOf(options, option), option).toBeDefined();
    expect(casesOf(options, option), option).toEqual(casesOf(rules, rule));
  }
  const script = read('ios/build-ipa.sh');
  for (const [, name = ''] of options.matchAll(/struct (\w+): WidgetConfigurationIntent/g)) expect(script).toContain(name);
});

it('виджеты: «Мой день» страница узнаёт по тому же kind, все виды разные и включены в расширение', () => {
  const sources = readdirSync(`${app}/Widgets`).filter((name) => name.endsWith('Widget.swift')).map((name) => read(`${app}/Widgets/${name}`));
  const kinds = sources.map((text) => /kind: "(app\.orbita\.\w+)"/.exec(text)?.[1]);
  expect(kinds).toContain(boardWidget);
  expect(new Set(kinds).size).toBe(sources.length);
  const bundle = read(`${app}/Widgets/OrbitaWidgets.swift`);
  for (const text of sources) expect(bundle).toContain(`${/struct (\w+Widget): Widget/.exec(text)?.[1]}()`);
  // Вся страница есть только с iOS 27: без проверки сборка для iOS 17 не прошла бы.
  const board = read(`${app}/Widgets/BoardWidget.swift`);
  expect(board).toContain('if #available(iOS 27.0, *) { return [.systemLarge, .systemExtraLargePortrait] }');
  expect(sources.join('').match(/systemExtraLargePortrait/g)).toHaveLength(1);
});

it('настройки сборки: iOS 17, только iPhone, id виджета внутри id приложения', () => {
  const settings = ofKind('XCBuildConfiguration').map(([, { buildSettings }]) => buildSettings as OldObject);
  const values = (key: string) => [...new Set(settings.flatMap((item) => (key in item ? [item[key]] : [])))];
  expect(values('IPHONEOS_DEPLOYMENT_TARGET')).toEqual(['17.0']);
  expect(values('TARGETED_DEVICE_FAMILY')).toEqual(['1']);
  expect(values('PRODUCT_BUNDLE_IDENTIFIER')).toEqual([config.appId, `${config.appId}.widgets`]);
  expect(read(`${app}/CapApp-SPM/Package.swift`)).toContain('.iOS(.v17)');
  expect(values('INFOPLIST_FILE')).toEqual(['App/Info.plist', 'Widgets/Info.plist']);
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
    CFBundleURLTypes: [{ CFBundleURLName: config.appId, CFBundleURLSchemes: ['orbita'] }],
  });
  // Без этих строк система закрывает приложение при первом обращении к микрофону.
  for (const key of ['NSMicrophoneUsageDescription', 'NSSpeechRecognitionUsageDescription']) expect(info[key], key).toMatch(/[а-я]/);
  // Обычный http и местная сеть остаются закрыты системой.
  expect(info).not.toHaveProperty('NSAppTransportSecurity');
  const widgets = plist(`${app}/Widgets/Info.plist`);
  expect(widgets.NSExtension).toEqual({ NSExtensionPointIdentifier: 'com.apple.widgetkit-extension' });
  expect(widgets).toMatchObject({ CFBundleDevelopmentRegion: 'ru', CFBundleLocalizations: ['ru'], CFBundlePackageType: 'XPC!' });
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
  const paths = ['App/Orbita', 'Shared', 'Widgets', 'Rules/Sources/Rules/Widgets'].flatMap((folder) =>
    readdirSync(`${app}/${folder}`).filter((name) => name.endsWith('.swift')).map((name) => `${app}/${folder}/${name}`),
  );
  for (const path of paths) {
    expect(read(path), path).not.toMatch(/\b(?:print|NSLog|os_log|Logger|CAPLog)\b/);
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
