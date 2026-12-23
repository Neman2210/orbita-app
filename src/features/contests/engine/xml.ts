import { unescapeHtml } from './entities';

const openTag = /<([^\s/>"'<]+)(?:[^>"']|"[^"]*"|'[^']*')*>/y;

/** Записи `<item>` из RSS: имя вложенного элемента и его текст. Бросает ошибку на испорченной ленте. */
export function rssItems(xml: string): Map<string, string>[] {
  // Защита от XML-бомб: нормальным лентам это не нужно.
  if (/<!(?:doctype|entity)/i.test(xml)) throw new Error('лента с DOCTYPE отклонена');
  const broken = () => new Error('это не лента RSS или она повреждена');
  const items: Map<string, string>[] = [];
  const path: string[] = [];
  let item: Map<string, string> | null = null;
  let itemDepth = 0;
  let field: { name: string; text: string } | null = null;

  const skipTo = (mark: string, from: number) => {
    const end = xml.indexOf(mark, from);
    if (end < 0) throw broken();
    return end + mark.length;
  };
  const onText = (text: string) => {
    if (field && path.length === itemDepth + 1) field.text += text;
  };

  let at = 0;
  while (at < xml.length) {
    const next = xml.indexOf('<', at);
    if (next !== at) onText(unescapeHtml(xml.slice(at, next < 0 ? undefined : next)));
    if (next < 0) break;
    if (xml.startsWith('<![CDATA[', next)) {
      at = skipTo(']]>', next + 9);
      onText(xml.slice(next + 9, at - 3));
    } else if (xml.startsWith('<!--', next)) {
      at = skipTo('-->', next + 4);
    } else if (xml.startsWith('<?', next)) {
      at = skipTo('?>', next + 2);
    } else if (xml.startsWith('</', next)) {
      at = skipTo('>', next);
      const name = xml.slice(next + 2, at - 1).trim();
      if (path.pop() !== name) throw broken();
      if (item && path.length === itemDepth && field) {
        if (!item.has(field.name)) item.set(field.name, field.text);
        field = null;
      } else if (item && path.length < itemDepth) {
        items.push(item);
        item = null;
      }
    } else {
      openTag.lastIndex = next;
      const tag = openTag.exec(xml);
      const name = tag?.[1];
      if (!tag || !name) throw broken();
      at = openTag.lastIndex;
      if (tag[0].endsWith('/>')) continue;
      path.push(name);
      if (!item && name === 'item') {
        item = new Map();
        itemDepth = path.length;
      } else if (item && path.length === itemDepth + 1) {
        field = { name, text: '' };
      }
    }
  }
  if (path.length || !/<(?:rss|rdf:RDF|channel)[\s>]/.test(xml)) throw broken();
  return items;
}
