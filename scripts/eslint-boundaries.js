import path from 'node:path';

const packages = /^(dexie|dexie-react-hooks|electron|@capacitor\/.+)$/;
/** Общий код «Сегодня», «Недели» и «Целей». Остальным разделам виден только его index.ts. */
const plannerUsers = ['today', 'week', 'goals', 'planner'];

/** Путь файла или модуля от src: `features/week/WeekPage`. `null`: не из src. */
function fromSrc(specifier, file) {
  if (specifier.startsWith('@/')) return path.posix.normalize(specifier.slice(2));
  if (!specifier.startsWith('.')) return null;
  const resolved = path.posix.join(path.posix.dirname(file), specifier);
  return resolved.startsWith('..') ? null : resolved;
}

const withoutExtension = (target) => target.replace(/\.(tsx?|jsx?)$/, '').replace(/\/index$/, '');

/** Причина запрета или `null`. `file` и `target` от src. */
function violation(file, target) {
  const [layer, name] = target.split('/');
  if (layer === 'data' && target !== 'data') return 'Данные только через "@/data".';
  if (layer === 'platform' && target !== 'platform') return 'Возможности платформы только через "@/platform".';
  if (!file.startsWith('features/')) return null;

  const own = file.split('/')[1];
  if (layer === 'sync' || layer === 'standalone') return 'Раздел не обращается к синхронизации и окнам виджетов.';
  if (layer !== 'features' || name === own) return null;
  if (name === 'planner') {
    if (plannerUsers.includes(own) || target === 'features/planner') return null;
    return 'Внутренности src/features/planner видят только today, week и goals, остальным открыт его index.ts.';
  }
  return target === `features/${name}` ? null : 'Чужой раздел импортируется только через его index.ts.';
}

/**
 * Границы слоёв для src/features, src/app и src/design. Проверяет import, export … from и import():
 * обычный no-restricted-imports не видит относительных путей и динамических импортов.
 */
const boundaries = {
  meta: { type: 'problem', schema: [], docs: { description: 'Границы разделов и слоёв' } },
  create(context) {
    const file = path.relative(path.join(context.cwd, 'src'), context.filename).replaceAll('\\', '/');

    function check(node, source, names = []) {
      if (!source || typeof source.value !== 'string') return;
      const specifier = source.value;
      if (packages.test(specifier)) {
        context.report({ node, message: `"${specifier}" здесь нельзя: данные через "@/data", платформа через "@/platform".` });
        return;
      }
      const resolved = fromSrc(specifier, file);
      if (resolved === null) {
        if (specifier.startsWith('.')) context.report({ node, message: 'Импорт выходит за пределы src.' });
        return;
      }
      const target = withoutExtension(resolved);
      const reason = violation(file, target);
      if (reason) context.report({ node, message: reason });
      // `store` открывает базу целиком: им пользуется только src/sync.
      else if (target === 'data' && names.some((name) => name === 'store' || name === '*')) {
        context.report({ node, message: '`store` только для src/sync. Разделу нужны `repos`, `atomically`, `useLive`.' });
      }
    }

    return {
      ImportDeclaration(node) {
        const names = node.specifiers.map((item) => (item.type === 'ImportSpecifier' ? item.imported.name : '*'));
        // `import data from` и `import * as data from` одинаково дают доступ ко всему модулю.
        check(node, node.source, names);
      },
      ExportAllDeclaration: (node) => check(node, node.source, ['*']),
      ExportNamedDeclaration: (node) =>
        check(
          node,
          node.source,
          node.specifiers.map((item) => item.local.name),
        ),
      ImportExpression(node) {
        if (node.source.type === 'Literal') check(node, node.source, ['*']);
        else context.report({ node, message: 'Путь в import() пишется строкой, иначе границы не проверить.' });
      },
      TSImportType: (node) => check(node, node.source ?? node.argument?.literal),
    };
  },
};

export default { rules: { boundaries } };
