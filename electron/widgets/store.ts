import { join } from 'node:path';
import { app } from 'electron';
import { z } from 'zod';
import { widgetOpacity } from '../../src/platform/types.ts';
import { createJsonFile, type JsonFile } from '../desktop/jsonFile.ts';
import { isPage } from './places.ts';

/** Id вида виджета попадает в адрес окна. Есть ли такой в этой версии, решает страница. */
export const widgetName = z.string().max(60).regex(/^[a-z0-9-]+$/);
export const widgetSize = z.enum(['S', 'M', 'L', 'XL']);
export const opacity = z.number().int().min(widgetOpacity.min).max(widgetOpacity.max);
const pixels = z.number().int().min(-20_000).max(20_000);
const length = z.number().int().min(1).max(20_000);

const itemSchema = z.object({
  id: z.uuid(),
  widget: widgetName,
  size: widgetSize,
  opacity,
  home: z.string(),
  places: z.record(z.string(), z.object({ x: pixels, y: pixels, width: length, height: length, label: z.string() })),
});
export type Item = z.output<typeof itemSchema>;

export const maxWidgets = 30;

export const storeSchema = z.object({
  // Одна испорченная строка пропадает одна, остальные виджеты остаются.
  items: z.array(z.unknown()).transform((rows) =>
    rows
      .flatMap((row) => {
        const parsed = itemSchema.safeParse(row);
        return parsed.success ? [parsed.data] : [];
      })
      // Окно ищется по id, поэтому копия с тем же id осталась бы без окна. Страница «Сегодня» бывает только одна.
      .filter((item, index, all) => all.findIndex((other) => other.id === item.id || (isPage(other) && isPage(item))) === index)
      .slice(0, maxWidgets),
  ),
});

/** Места и вид виджетов этого ПК. Не синхронизируются: мониторы у каждого компьютера свои. */
export const openStore = (): JsonFile<{ items: Item[] }> =>
  createJsonFile(join(app.getPath('userData'), 'widgets.json'), storeSchema, { items: [] });
