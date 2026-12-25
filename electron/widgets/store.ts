import { constants } from 'node:fs';
import { copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { app } from 'electron';
import { z } from 'zod';
import { widgetBackgrounds, widgetClear, widgetOpacity, type WidgetLook } from '../../src/platform/types.ts';
import { createJsonFile, type JsonFile } from '../desktop/jsonFile.ts';
import { isPage } from './places.ts';

/** Id вида виджета попадает в адрес окна. Есть ли такой в этой версии, решает страница. */
export const widgetName = z.string().max(60).regex(/^[a-z0-9-]+$/);
export const widgetSize = z.enum(['S', 'M', 'L', 'XL']);
export const opacity = z.number().int().min(widgetOpacity.min).max(widgetOpacity.max);
export const clear = z.number().int().min(widgetClear.min).max(widgetClear.max).nullable();
export const background = z.enum(widgetBackgrounds);
const pixels = z.number().int().min(-20_000).max(20_000);
const length = z.number().int().min(1).max(20_000);
const index = z.number().int().min(0).max(500);
const count = z.number().int().min(1).max(500);
const label = z.string();

const span = z.object({ cols: count, rows: count });
const recorded = z.object({ col: index, row: index, cols: count, rows: count, grid: span });
const places = z.record(
  z.string(),
  z.union([
    recorded.extend({ label, want: span.optional().catch(undefined), was: recorded.optional().catch(undefined) }),
    z.object({ x: pixels, y: pixels, width: length, height: length, label }),
  ]),
);
const itemSchema = z.object({
  id: z.uuid(),
  widget: widgetName,
  size: widgetSize,
  opacity: opacity.nullable(),
  clear: clear.default(null),
  background: background.nullable().default(null),
  home: z.string(),
  places,
});
export type Item = z.output<typeof itemSchema>;

export const maxWidgets = 30;
export const initialLook: WidgetLook = { background: 'app', opacity: widgetOpacity.initial, clear: null };

const beforeSchema = z.array(z.object({ id: z.uuid(), home: z.string(), places }));

export const storeSchema = z
  .object({
    /** Файлы до появления сетки номера не имеют. */
    version: z.literal([1, 2]).catch(1),
    // Одна испорченная строка пропадает одна, остальные виджеты остаются.
    items: z.array(z.unknown()).transform((rows) =>
      rows
        .flatMap((row) => {
          const parsed = itemSchema.safeParse(row);
          return parsed.success ? [parsed.data] : [];
        })
        // Окно ищется по id, поэтому копия с тем же id осталась бы без окна. Страница «Сегодня» бывает только одна.
        .filter((item, at, all) => all.findIndex((other) => other.id === item.id || (isPage(other) && isPage(item))) === at)
        .slice(0, maxWidgets),
    ),
    look: z.object({ background, opacity, clear: clear.default(null) }).catch(initialLook),
    /** Всё спрятано со стола. */
    hidden: z.boolean().catch(false),
    /** Места до «Разложить ровно». */
    before: beforeSchema.nullable().catch(null),
  })
  .transform((file) =>
    // Раньше плотность была у каждого виджета. Кто её не менял, берёт общую.
    file.version === 2 ? file : { ...file, items: file.items.map((item) => (item.opacity === widgetOpacity.initial ? { ...item, opacity: null } : item)) },
  );
export type Saved = z.output<typeof storeSchema>;

/** Места и вид виджетов этого ПК. Не синхронизируются: мониторы у каждого компьютера свои. */
export const openStore = (): JsonFile<Saved> =>
  createJsonFile<Saved>(join(app.getPath('userData'), 'widgets.json'), storeSchema, { version: 2, items: [], look: initialLook, hidden: false, before: null });

/** Файл с местами в пикселях остаётся рядом. Уже отложенный не перезаписывается. */
export async function keepOldFile(): Promise<void> {
  const folder = app.getPath('userData');
  await copyFile(join(folder, 'widgets.json'), join(folder, 'widgets.before-grid.json'), constants.COPYFILE_EXCL).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'EEXIST') throw error;
  });
}
