/**
 * Единая политика безопасности содержимого.
 * Попадает в <meta> собранного index.html и в заголовок ответа протокола app:// в Electron.
 * Новый внешний адрес добавляется только сюда.
 */
const directives: Record<string, readonly string[]> = {
  'default-src': ["'self'"],
  'script-src': ["'self'"],
  // Tiptap и React добавляют инлайновые стили.
  'style-src': ["'self'", "'unsafe-inline'"],
  'font-src': ["'self'"],
  'img-src': [
    "'self'",
    'data:',
    'blob:',
    'https://avatars.githubusercontent.com',
    'https://yt3.ggpht.com',
    'https://i.ytimg.com',
  ],
  'connect-src': [
    "'self'",
    'https://api.github.com',
    'https://www.googleapis.com',
    'https://*.supabase.co',
    'wss://*.supabase.co',
    // Мини-чат, только с ключом владельца.
    'https://api.anthropic.com',
  ],
  'worker-src': ["'self'"],
  'manifest-src': ["'self'"],
  'object-src': ["'none'"],
  'base-uri': ["'none'"],
  'form-action': ["'none'"],
};

export const contentSecurityPolicy = Object.entries(directives)
  .map(([name, values]) => `${name} ${values.join(' ')}`)
  .join('; ');
