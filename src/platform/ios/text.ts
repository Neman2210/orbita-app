/** Байты страницы из base64 в текст. Кодировка из заголовка, иначе из начала документа, иначе UTF-8: как на ПК. */
export function decodePage(base64: string, contentType: string): string {
  const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  const pattern = /(?:charset|encoding)\s*=\s*["']?([\w-]+)/i;
  const start = new TextDecoder('latin1').decode(bytes.subarray(0, 1024));
  const label = (pattern.exec(contentType) ?? pattern.exec(start))?.[1];
  try {
    return new TextDecoder(label ?? 'utf-8').decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}
