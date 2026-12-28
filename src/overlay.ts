import { AI_LABEL_TEXT, DEFAULT_CTA, OUTPUT_HEIGHT, OUTPUT_WIDTH } from './constants';
import { canvasToBlob, loadImageElement } from './media';
import type { DesignOptions, Project, Scene } from './types';
import { clamp } from './utils';

export const OVERLAY_W = OUTPUT_WIDTH;
export const OVERLAY_H = OUTPUT_HEIGHT;

export const CARD_RECT = { x: 40, y: 1536, w: 1000, h: 236, r: 40 };
const AI_LABEL_RECT = { x: 48, y: 84, h: 58 };
const FONT_STACK = '"Manrope Variable", "Manrope", -apple-system, "Segoe UI", sans-serif';

function font(weight: number, size: number): string {
  return `${weight} ${size}px ${FONT_STACK}`;
}

let fontsPromise: Promise<void> | null = null;

export function ensureOverlayFonts(): Promise<void> {
  if (!fontsPromise) {
    fontsPromise = (async () => {
      try {
        if (typeof document !== 'undefined' && document.fonts) {
          await Promise.all([
            document.fonts.load('700 54px "Manrope Variable"'),
            document.fonts.load('800 44px "Manrope Variable"'),
            document.fonts.load('600 26px "Manrope Variable"'),
            document.fonts.load('500 25px "Manrope Variable"'),
          ]);
          await document.fonts.ready;
        }
      } catch {
        // Canvas falls back to system sans-serif if the font is unavailable.
      }
    })();
  }
  return fontsPromise;
}

export async function loadOverlayImage(url: string | undefined): Promise<HTMLImageElement | null> {
  if (!url) return null;
  try {
    return await loadImageElement(url);
  } catch {
    return null;
  }
}

function pathRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth || !current) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = truncateLine(ctx, kept[maxLines - 1], maxWidth);
    return kept;
  }
  return lines;
}

function truncateLine(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let guess = text;
  while (guess.length > 1 && ctx.measureText(`${guess}…`).width > maxWidth) {
    guess = guess.slice(0, -1);
  }
  return `${guess.trimEnd()}…`;
}

function fitFontSize(
  ctx: CanvasRenderingContext2D,
  text: string,
  weight: number,
  maxWidth: number,
  startSize: number,
  minSize: number,
): number {
  let size = startSize;
  while (size > minSize) {
    ctx.font = font(weight, size);
    if (ctx.measureText(text).width <= maxWidth) break;
    size -= 1;
  }
  return size;
}

function drawAiLabel(ctx: CanvasRenderingContext2D): void {
  // This label is part of the overlay renderer and has no off switch.
  const padX = 22;
  const dot = 12;
  const gap = 10;
  ctx.save();
  ctx.font = font(700, 26);
  const textW = ctx.measureText(AI_LABEL_TEXT).width;
  const w = padX + dot + gap + textW + padX;
  const h = AI_LABEL_RECT.h;
  const x = AI_LABEL_RECT.x;
  const y = AI_LABEL_RECT.y;
  pathRoundRect(ctx, x, y, w, h, h / 2);
  ctx.fillStyle = 'rgba(12, 10, 9, 0.76)';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x + padX + dot / 2, y + h / 2, dot / 2, 0, Math.PI * 2);
  ctx.fillStyle = '#FF8A4F';
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(AI_LABEL_TEXT, x + padX + dot + gap, y + h / 2 + 1);
  ctx.restore();
}

function drawCaption(ctx: CanvasRenderingContext2D, design: DesignOptions, text: string): void {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return;
  const size = clamp(Math.round(design.captionSize), 36, 76);
  ctx.save();
  ctx.font = font(700, size);
  const lines = wrapText(ctx, clean, 820, 6);
  const lineHeight = Math.round(size * 1.22);
  let widest = 0;
  for (const line of lines) widest = Math.max(widest, ctx.measureText(line).width);
  const padX = 44;
  const padY = 30;
  const bubbleW = Math.min(984, widest + padX * 2);
  const bubbleH = lines.length * lineHeight + padY * 2;
  const x = (OVERLAY_W - bubbleW) / 2;

  let top: number;
  if (design.captionPos === 'top') top = 168;
  else if (design.captionPos === 'middle') top = Math.round(824 - bubbleH / 2);
  else top = CARD_RECT.y - 34 - bubbleH;
  top = Math.max(162, Math.min(top, CARD_RECT.y - 26 - bubbleH));

  const bg = design.captionBg;
  const textColor = bg === 'orange' ? '#1D0E06' : design.captionColor || '#FFF7EC';

  if (bg !== 'none') {
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.38)';
    ctx.shadowBlur = 26;
    ctx.shadowOffsetY = 10;
    pathRoundRect(ctx, x, top, bubbleW, bubbleH, 38);
    ctx.fillStyle = bg === 'orange' ? '#FF7A45' : 'rgba(17, 13, 11, 0.84)';
    ctx.fill();
    ctx.restore();
    pathRoundRect(ctx, x, top, bubbleW, bubbleH, 38);
    ctx.lineWidth = 2;
    ctx.strokeStyle = bg === 'orange' ? 'rgba(255, 255, 255, 0.22)' : 'rgba(255, 255, 255, 0.15)';
    ctx.stroke();
  }

  ctx.font = font(700, size);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.lineJoin = 'round';
  const centerX = OVERLAY_W / 2;
  for (let i = 0; i < lines.length; i += 1) {
    const y = top + padY + i * lineHeight;
    if (bg === 'none') {
      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
      ctx.shadowBlur = 18;
      ctx.shadowOffsetY = 6;
      ctx.lineWidth = Math.max(8, Math.round(size * 0.17));
      ctx.strokeStyle = 'rgba(8, 7, 6, 0.88)';
      ctx.strokeText(lines[i], centerX, y);
      ctx.restore();
      ctx.fillStyle = textColor;
      ctx.fillText(lines[i], centerX, y);
    } else {
      ctx.fillStyle = textColor;
      ctx.fillText(lines[i], centerX, y);
    }
  }
  ctx.restore();
}

function drawPhotoPlaceholder(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  ctx.save();
  ctx.fillStyle = 'rgba(38, 31, 26, 0.9)';
  ctx.beginPath();
  ctx.arc(x + w / 2, y + h / 2 - 6, w * 0.22, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#FF8A4F';
  ctx.beginPath();
  ctx.arc(x + w * 0.41, y + h / 2 - 14, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawProductCard(ctx: CanvasRenderingContext2D, project: Project, photoImg: HTMLImageElement | null): void {
  const product = project.product;
  const design = project.design;
  const card = CARD_RECT;
  ctx.save();

  // Card backing
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
  ctx.shadowBlur = 38;
  ctx.shadowOffsetY = 16;
  pathRoundRect(ctx, card.x, card.y, card.w, card.h, card.r);
  ctx.fillStyle = 'rgba(18, 14, 12, 0.94)';
  ctx.fill();
  ctx.restore();
  pathRoundRect(ctx, card.x, card.y, card.w, card.h, card.r);
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.stroke();

  // Real product photo in a soft ivory tile
  const tile = { x: 64, y: 1570, w: 168, h: 168, r: 28 };
  ctx.save();
  pathRoundRect(ctx, tile.x, tile.y, tile.w, tile.h, tile.r);
  ctx.clip();
  ctx.fillStyle = '#F4ECE2';
  ctx.fillRect(tile.x, tile.y, tile.w, tile.h);
  if (photoImg && photoImg.naturalWidth > 0 && photoImg.naturalHeight > 0) {
    const scale = Math.min(tile.w / photoImg.naturalWidth, tile.h / photoImg.naturalHeight);
    const dw = photoImg.naturalWidth * scale;
    const dh = photoImg.naturalHeight * scale;
    ctx.drawImage(photoImg, tile.x + (tile.w - dw) / 2, tile.y + (tile.h - dh) / 2, dw, dh);
  } else {
    drawPhotoPlaceholder(ctx, tile.x, tile.y, tile.w, tile.h);
  }
  ctx.restore();
  pathRoundRect(ctx, tile.x, tile.y, tile.w, tile.h, tile.r);
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.stroke();

  // Price, name, offer
  const textX = 258;
  const textW = 430;
  const price = product.price.trim() || 'Price';
  const priceSize = fitFontSize(ctx, price, 800, textW, 44, 30);
  ctx.font = font(800, priceSize);
  ctx.fillStyle = '#FF9057';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(price, textX, 1559);

  const name = product.name.trim() || 'Product name';
  ctx.font = font(700, 35);
  ctx.fillStyle = '#FFF7EC';
  const nameLines = wrapText(ctx, name, textW, 2);
  nameLines.forEach((line, index) => {
    ctx.fillText(index === 1 ? truncateLine(ctx, line, textW) : line, textX, 1614 + index * 40);
  });

  const offer = product.offer.trim();
  if (offer) {
    ctx.font = font(600, 25);
    ctx.fillStyle = '#C8BBAD';
    ctx.fillText(truncateLine(ctx, offer.replace(/\s+/g, ' '), textW), textX, 1695);
  }

  // Call-to-action button
  const btn = { x: 716, y: 1604, w: 300, h: 100, r: 28 };
  ctx.save();
  ctx.shadowColor = 'rgba(255, 111, 48, 0.3)';
  ctx.shadowBlur = 22;
  ctx.shadowOffsetY = 6;
  pathRoundRect(ctx, btn.x, btn.y, btn.w, btn.h, btn.r);
  const gradient = ctx.createLinearGradient(btn.x, btn.y, btn.x + btn.w, btn.y + btn.h);
  gradient.addColorStop(0, '#FF9B60');
  gradient.addColorStop(1, '#FF6B2C');
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.restore();

  const ctaRaw = (design.ctaText || DEFAULT_CTA).replace(/\s+/g, ' ').trim() || DEFAULT_CTA;
  const maxCtaWidth = btn.w - 44;
  const ctaSize = fitFontSize(ctx, ctaRaw, 800, maxCtaWidth, 29, 17);
  ctx.font = font(800, ctaSize);
  const cta = truncateLine(ctx, ctaRaw, maxCtaWidth);
  ctx.fillStyle = '#211007';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(cta, btn.x + btn.w / 2, btn.y + btn.h / 2 + 1);

  ctx.restore();
}

/** Draw the complete transparent 1080x1920 overlay for one scene. */
export function drawOverlay(
  ctx: CanvasRenderingContext2D,
  project: Project,
  scene: Scene | null,
  photoImg: HTMLImageElement | null,
): void {
  ctx.save();
  ctx.clearRect(0, 0, OVERLAY_W, OVERLAY_H);
  drawProductCard(ctx, project, photoImg);
  if (project.design.captionsEnabled && scene && scene.text.trim()) {
    drawCaption(ctx, project.design, scene.text);
  }
  drawAiLabel(ctx);
  ctx.restore();
}

export function buildOverlayCanvas(
  project: Project,
  scene: Scene | null,
  photoImg: HTMLImageElement | null,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = OVERLAY_W;
  canvas.height = OVERLAY_H;
  const ctx = canvas.getContext('2d');
  if (ctx) drawOverlay(ctx, project, scene, photoImg);
  return canvas;
}

export async function buildOverlayBlob(
  project: Project,
  scene: Scene | null,
  photoImg: HTMLImageElement | null,
): Promise<Blob> {
  const canvas = buildOverlayCanvas(project, scene, photoImg);
  const blob = await canvasToBlob(canvas, 'image/png');
  if (!blob) throw new Error('The overlay image could not be created on this browser.');
  return blob;
}

/** Cover-fit any drawable source (image or video) into a destination rectangle. */
export function drawCoverSource(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  sourceW: number,
  sourceH: number,
  destW: number,
  destH: number,
): void {
  if (!sourceW || !sourceH) return;
  const scale = Math.max(destW / sourceW, destH / sourceH);
  const sw = destW / scale;
  const sh = destH / scale;
  const sx = (sourceW - sw) / 2;
  const sy = (sourceH - sh) / 2;
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, destW, destH);
}

/** A still backdrop used before a clip is uploaded or while a frame loads. */
export function drawPreviewBackdrop(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  photoImg: HTMLImageElement | null,
): void {
  ctx.save();
  ctx.fillStyle = '#15110E';
  ctx.fillRect(0, 0, width, height);
  if (photoImg && photoImg.naturalWidth > 0) {
    ctx.save();
    ctx.globalAlpha = 0.34;
    drawCoverSource(ctx, photoImg, photoImg.naturalWidth, photoImg.naturalHeight, width, height);
    ctx.restore();
  }
  const shade = ctx.createLinearGradient(0, 0, 0, height);
  shade.addColorStop(0, 'rgba(13, 10, 8, 0.35)');
  shade.addColorStop(0.52, 'rgba(13, 10, 8, 0.62)');
  shade.addColorStop(1, 'rgba(13, 10, 8, 0.94)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, width, height);
  const glow = ctx.createRadialGradient(width * 0.8, height * 0.16, 8, width * 0.8, height * 0.16, width * 0.85);
  glow.addColorStop(0, 'rgba(255, 132, 74, 0.26)');
  glow.addColorStop(1, 'rgba(255, 132, 74, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
}
