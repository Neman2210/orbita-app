/**
 * Тесты никогда не обращаются к настоящему кампусу: его имя не находится ни в одном разделе браузера.
 * Аргумент Chromium, поэтому действует и на веб, и на все окна и сессии Electron.
 */
export const noCampus = '--host-resolver-rules=MAP *.example.edu ~NOTFOUND';
