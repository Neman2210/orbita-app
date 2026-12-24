import type { CSSProperties } from 'react';
import type { Project } from '@/data';

export const statusTitles: Record<Project['status'], string> = { active: 'В работе', paused: 'На паузе', done: 'Готов' };

/** Цвет проекта для метки и линий графика. */
export const toneOf = ({ color }: Project) => ({ '--tone': color ? `var(--swatch-${color})` : 'var(--accent)' }) as CSSProperties;
