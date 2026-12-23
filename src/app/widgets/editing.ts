import { createContext } from 'react';

/** Включает правку сетки. `null` вне экрана «Сегодня», например в отдельном окне виджета. */
export const StartEditing = createContext<(() => void) | null>(null);
