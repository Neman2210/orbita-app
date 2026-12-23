/** Файл читают и страница, и main, поэтому импортов здесь нет: у каждого свой путь к `deriveId`. */
export const builtinIds = ['claude', 'chatgpt', 'browser', 'telegram'] as const;
export type BuiltinId = (typeof builtinIds)[number];

/** Части для `deriveId`: id готового ярлыка одинаков на всех устройствах, в интерфейсе и в main. */
export const builtinIdParts = (id: BuiltinId) => ['launcherItems', 'builtin', id] as const;
