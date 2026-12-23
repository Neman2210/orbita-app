export const appScheme = 'app';
export const appOrigin = `${appScheme}://orbita`;

let devOrigin: string | null = null;

/** Адрес Vite при разработке. В собранном приложении не используется. */
export function setDevServer(url: string): void {
  devOrigin = new URL(url).origin;
}

export const appUrl = (path = '/') => `${devOrigin ?? appOrigin}${path}`;

/** `new URL('app://…').origin` в Node равен "null", поэтому сравниваем схему и хост. */
export function isAppUrl(url: string): boolean {
  if (!URL.canParse(url)) return false;
  const { protocol, host } = new URL(url);
  return `${protocol}//${host}` === (devOrigin ?? appOrigin);
}
