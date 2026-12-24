import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.orbita.mobile',
  appName: 'Орбита',
  webDir: 'dist',
  // Цвет до первой отрисовки, тот же, что в index.html.
  backgroundColor: '#070a08',
  // Журнал Capacitor печатает начало каждого ответа нативной части, а там бывают ключи и страницы кампуса.
  loggingBehavior: 'none',
  zoomEnabled: false,
  ios: {
    contentInset: 'never',
    allowsLinkPreview: false,
    webContentsDebuggingEnabled: false,
  },
  // Остальное делает свой плагин ios/App/App/Orbita: встроенный браузер и Preferences в сборку не идут.
  includePlugins: ['@capacitor/app'],
  plugins: {
    // Иначе страница могла бы ходить куда угодно в обход запретов и читать cookies.
    CapacitorHttp: { enabled: false, disabled: true },
    CapacitorCookies: { enabled: false, disabled: true },
  },
};

export default config;
