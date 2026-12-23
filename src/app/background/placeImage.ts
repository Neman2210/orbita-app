import type { WallpaperFit } from '@/platform';

interface Size {
  width: number;
  height: number;
}

interface Rect extends Size {
  x: number;
  y: number;
}

/** Куда рисовать картинку на экране, чтобы совпало с рабочим столом Windows. */
export function placeImage(fit: WallpaperFit, image: Size, area: Size, scale = 1): Rect[] {
  const centered = (width: number, height: number): Rect => ({
    x: (area.width - width) / 2,
    y: (area.height - height) / 2,
    width,
    height,
  });
  const ratios = [area.width / image.width, area.height / image.height] as const;
  switch (fit) {
    case 'stretch':
      return [{ x: 0, y: 0, ...area }];
    case 'fit': {
      const ratio = Math.min(...ratios);
      return [centered(image.width * ratio, image.height * ratio)];
    }
    // «По центру» и «Замостить» рисуются пиксель в пиксель, без учёта масштаба Windows.
    case 'center':
      return [centered(image.width / scale, image.height / scale)];
    case 'tile': {
      const [width, height] = [image.width / scale, image.height / scale];
      const tiles: Rect[] = [];
      for (let y = 0; y < area.height; y += height) {
        for (let x = 0; x < area.width; x += width) tiles.push({ x, y, width, height });
      }
      return tiles;
    }
    // «Растянуть на все экраны» отличается только областью, её присылает main.
    case 'fill':
    case 'span': {
      const ratio = Math.max(...ratios);
      return [centered(image.width * ratio, image.height * ratio)];
    }
  }
}
