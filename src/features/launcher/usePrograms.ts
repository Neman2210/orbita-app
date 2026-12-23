import { useCallback, useEffect, useState } from 'react';
import { getPlatform } from '@/platform';

/** Какие ярлыки связаны с программами этого ПК: id и имя файла. `undefined`: ищем. На iPhone и в вебе пусто. */
export function usePrograms(): { programs: ReadonlyMap<string, string> | undefined; reload: () => Promise<void> } {
  const [programs, setPrograms] = useState<ReadonlyMap<string, string>>();

  const reload = useCallback(async () => {
    const list = await (getPlatform().desktop?.listPrograms() ?? Promise.resolve([])).catch(() => []);
    setPrograms(new Map(list.map(({ itemId, name }) => [itemId, name])));
  }, []);

  useEffect(() => {
    const refresh = () => void reload();
    refresh();
    // Программу могли установить или выбрать в другом окне.
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [reload]);

  return { programs, reload };
}
