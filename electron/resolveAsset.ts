import { extname, join, normalize, sep } from 'node:path';

/**
 * Файл сборки для пути из адреса или `null`, если путь выходит за её пределы.
 * Адреса разделов (`/notes`) расширения не имеют и ведут на index.html.
 */
export function resolveAsset(root: string, pathname: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  if (!extname(decoded)) return join(root, 'index.html');
  const file = normalize(join(root, decoded));
  return file.startsWith(normalize(root) + sep) ? file : null;
}
