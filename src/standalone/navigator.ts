import { createPath, type Navigator } from 'react-router';
import { getPlatform } from '@/platform';

/** Ссылка внутри окна открывает раздел в главном окне, а сам виджет остаётся на месте. */
const openInApp: Navigator['push'] = (to) => {
  void getPlatform().openSection(typeof to === 'string' ? to : createPath(to));
};

export const navigator: Navigator = {
  createHref: (to) => (typeof to === 'string' ? to : createPath(to)),
  push: openInApp,
  replace: openInApp,
  go: () => undefined,
};
