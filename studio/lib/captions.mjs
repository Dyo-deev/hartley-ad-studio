/** Word-timed captions as ASS subtitles (burned in by FFmpeg/libass). */
import { CAPTION_SIZE, TEXT_SIZES, chunkEnd, chunkWords, joinWords, scriptOf, spaced, splitWords, titleLines, wrap } from './words.mjs';

export { CAPTION_SIZE, TEXT_SIZES, chunkWords, wrap };

const fmt = (t) => {
  const cs = Math.max(0, Math.round(t * 100));
  const h = Math.floor(cs / 360000); const m = Math.floor((cs % 360000) / 6000); const s = Math.floor((cs % 6000) / 100); const c = cs % 100;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(c).padStart(2, '0')}`;
};
const esc = (w) => w.replace(/[{}\\]/g, '').replace(/\n/g, ' ');

export const CAPTION_STYLES = {
  'word-pop': 'Current word pops in colour while the phrase stays on screen',
  karaoke: 'Phrase fills with colour word by word',
  classic: 'Whole phrase, white with a dark outline',
};

/** The fonts that are burned in. Poppins has Latin and Hindi letters; Japanese and Chinese have their own. */
export const CAPTION_FONTS = {
  latin: { family: 'Poppins ExtraBold', bold: 0, model: 'font-poppins', file: 'Poppins-ExtraBold.ttf' },
  ja: { family: 'Noto Sans JP', bold: 1, model: 'font-noto-cjk', file: 'NotoSansJP-Bold.otf' },
  zh: { family: 'Noto Sans SC', bold: 1, model: 'font-noto-cjk', file: 'NotoSansSC-Bold.otf' },
};
const captionScript = (lines, language) => scriptOf(lines.map((l) => l.words.map((w) => w.w).join('')).join(''), language);

/** The fonts a video needs for its captions and texts: keys of CAPTION_FONTS. */
export function fontsNeeded(lines, texts, language = '') {
  return [...new Set([...(lines.length ? [captionScript(lines, language)] : []), ...texts.map((t) => scriptOf(String(t.text), language))])];
}

/** The font models a video in this language needs for its captions. */
export const fontModelsFor = (language = '') => [...new Set(['font-poppins', CAPTION_FONTS[language.startsWith('ja') ? 'ja' : /^(cmn|zh)/.test(language) ? 'zh' : 'latin'].model])];

/** Words side by side, with spaces only where the language has them. `shown[i]` is what is drawn for `words[i]`. */
const glue = (words, shown) => shown.reduce((s, x, i) => s + (i && spaced(words[i - 1].w, words[i].w) ? ' ' : '') + x, '');

/**
 * @param lines [{ words: [{w,start,end}] }] with ABSOLUTE times in seconds
 * @param opts { style, width, height, fontSize, accent, position, texts, language }
 */
export function buildAss(lines, { style = 'word-pop', width = 1080, height = 1920, fontSize = CAPTION_SIZE, accent = '#FFD400', position = 'low', texts = [], language = '' } = {}) {
  const acc = bgr(accent);
  const font = CAPTION_FONTS[captionScript(lines, language)];
  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: ${width}
PlayResY: ${height}
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Cap,${font.family},${fontSize},&H00FFFFFF,${acc},&H00101010,&H80000000,${-font.bold},0,0,0,100,100,0,0,1,7,2,${position === 'middle' ? 5 : position === 'top' ? 8 : 2},90,90,${Math.round(height * (position === 'top' ? 0.16 : 0.26))},1
Style: Text,${CAPTION_FONTS.latin.family},${fontSize},&H00FFFFFF,&H00FFFFFF,&H00101010,&H80000000,0,0,0,0,100,100,0,0,1,5,2,5,80,80,0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
  const ev = [];
  for (const line of lines) {
    const chunks = chunkWords(line.words);
    for (const [k, chunk] of chunks.entries()) {
      const upper = (s) => esc(s).toUpperCase();
      const cStart = chunk[0].start; const cEnd = chunkEnd(chunks, k);
      if (style === 'classic') {
        ev.push(`Dialogue: 0,${fmt(cStart)},${fmt(cEnd)},Cap,,0,0,0,,{\\fad(80,80)}${glue(chunk, chunk.map((w) => upper(w.w)))}`);
      } else if (style === 'karaoke') {
        const txt = glue(chunk, chunk.map((w, i) => { const next = chunk[i + 1]; const dur = Math.max(1, Math.round(((next ? next.start : cEnd) - w.start) * 100)); return `{\\kf${dur}}${upper(w.w)}`; }));
        ev.push(`Dialogue: 0,${fmt(cStart)},${fmt(cEnd)},Cap,,0,0,0,,{\\fad(60,60)}${txt}`);
      } else {
        chunk.forEach((w, i) => {
          const s = i === 0 ? cStart : w.start;
          const next = chunk[i + 1];
          const e = next ? next.start : cEnd;
          const txt = glue(chunk, chunk.map((x, j) => (j === i ? `{\\c${acc}\\fscx118\\fscy118\\t(0,90,\\fscx108\\fscy108)}${upper(x.w)}{\\c&H00FFFFFF&\\fscx100\\fscy100}` : upper(x.w))));
          ev.push(`Dialogue: 0,${fmt(s)},${fmt(Math.max(e, s + 0.08))},Cap,,0,0,0,,${txt}`);
        });
      }
    }
  }
  for (const t of texts) ev.push(textEvent(t, { width, height, fontSize, language }));
  return header + ev.join('\n') + '\n';
}

const bgr = (hex) => { const h = hex.replace('#', ''); return `&H00${h.slice(4, 6)}${h.slice(2, 4)}${h.slice(0, 2)}`.toUpperCase(); };

export const TEXT_LOOKS = { outline: 'White text with a dark outline', box: 'Text on a dark box', plain: 'Text with a soft shadow' };

/** A title or note placed on the picture: { text, start, duration, y (0..1), size, look, color }. */
function textEvent(t, { width, height, fontSize, language }) {
  const size = Math.round(fontSize * (TEXT_SIZES[t.size] || 1));
  const lines = titleLines(String(t.text).replace(/[{}\\]/g, ''), t.size, language);
  const font = CAPTION_FONTS[scriptOf(String(t.text), language)];
  const face = font === CAPTION_FONTS.latin ? '' : `\\fn${font.family}\\b${font.bold}`;
  const look = t.look === 'box' ? `\\bord${Math.round(size * 0.22)}\\shad0\\3c&H101010&\\3a&H30&\\4a&HFF&` : t.look === 'plain' ? '\\bord0\\shad3' : `\\bord${Math.round(size * 0.08)}\\shad2`;
  const pos = `\\pos(${Math.round(width / 2)},${Math.round(height * Math.min(0.92, Math.max(0.06, t.y ?? 0.2)))})`;
  return `Dialogue: 1,${fmt(t.start)},${fmt(t.start + t.duration)},Text,,0,0,0,,{\\an5${pos}${face}\\fs${size}\\c${bgr(t.color || '#FFFFFF')}&${look}\\fad(120,120)}${lines.join('\\N')}`;
}

/** Give an edited caption text new word times, keeping the times of words that did not change. */
export function retime(words, text, language = '') {
  const next = splitWords(text, language).slice(0, 200);
  if (!next.length || !words.length) return [];
  if (next.length === words.length) return words.map((w, i) => ({ ...w, w: next[i].slice(0, 40) }));
  const same = (a, b) => a.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '') === b.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  let a = 0; while (a < Math.min(words.length, next.length) && same(words[a].w, next[a])) a++;
  let z = 0; while (z < Math.min(words.length, next.length) - a && same(words[words.length - 1 - z].w, next[next.length - 1 - z])) z++;
  const from = a ? words[a - 1].end : words[0].start;
  const to = z ? words[words.length - z].start : words.at(-1).end;
  const mid = next.slice(a, next.length - z);
  const total = mid.reduce((n, w) => n + w.length + 1, 0) || 1;
  let t = from;
  const made = mid.map((w) => { const d = ((w.length + 1) / total) * Math.max(0.05 * mid.length, to - from); const o = { w: w.slice(0, 40), start: +t.toFixed(3), end: +(t + d).toFixed(3) }; t += d; return o; });
  const keep = (w, x) => ({ ...w, w: x.slice(0, 40) });
  return [...words.slice(0, a).map((w, i) => keep(w, next[i])), ...made, ...words.slice(words.length - z).map((w, i) => keep(w, next[next.length - z + i]))];
}

/** Standard subtitle file (for players, YouTube or translation). `lines` as in buildAss. */
export function buildSrt(lines) {
  const t = (s) => { const ms = Math.max(0, Math.round(s * 1000)); const p = (n, l = 2) => String(n).padStart(l, '0'); return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`; };
  return lines.flatMap((l) => { const chunks = chunkWords(l.words, 7, 38); return chunks.map((c, k) => ({ c, end: chunkEnd(chunks, k) })); }).map(({ c, end }, i) => `${i + 1}\n${t(c[0].start)} --> ${t(end)}\n${joinWords(c.map((w) => w.w))}\n`).join('\n');
}
