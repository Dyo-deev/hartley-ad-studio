/** Word-timed captions as ASS subtitles (burned in by FFmpeg/libass). */

const fmt = (t) => {
  const cs = Math.max(0, Math.round(t * 100));
  const h = Math.floor(cs / 360000); const m = Math.floor((cs % 360000) / 6000); const s = Math.floor((cs % 6000) / 100); const c = cs % 100;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(c).padStart(2, '0')}`;
};
const esc = (w) => w.replace(/[{}\\]/g, '').replace(/\n/g, ' ');

/** Split words into readable chunks of up to `max` words / `chars` characters, breaking at sentence ends. */
export function chunkWords(words, max = 4, chars = 22) {
  const chunks = [];
  let cur = [];
  const len = (arr) => arr.reduce((a, w) => a + w.w.length + 1, 0);
  for (const w of words) {
    if (cur.length && (cur.length >= max || len(cur) + w.w.length > chars)) { chunks.push(cur); cur = []; }
    cur.push(w);
    if (/[.!?…]$/.test(w.w)) { chunks.push(cur); cur = []; }
  }
  if (cur.length) chunks.push(cur);
  return chunks;
}

export const CAPTION_STYLES = {
  'word-pop': 'Current word pops in colour while the phrase stays on screen',
  karaoke: 'Phrase fills with colour word by word',
  classic: 'Whole phrase, white with a dark outline',
};

/**
 * @param lines [{ words: [{w,start,end}] }] with ABSOLUTE times in seconds
 * @param opts { style, width, height, font, fontSize, accent }
 */
export function buildAss(lines, { style = 'word-pop', width = 1080, height = 1920, font = 'Poppins ExtraBold', fontSize = 78, accent = '#FFD400', position = 'low', texts = [] } = {}) {
  const acc = bgr(accent);
  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: ${width}
PlayResY: ${height}
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Cap,${font},${fontSize},&H00FFFFFF,${acc},&H00101010,&H80000000,0,0,0,0,100,100,0,0,1,7,2,${position === 'middle' ? 5 : position === 'top' ? 8 : 2},90,90,${Math.round(height * (position === 'top' ? 0.16 : 0.26))},1
Style: Text,${font},${fontSize},&H00FFFFFF,&H00FFFFFF,&H00101010,&H80000000,0,0,0,0,100,100,0,0,1,5,2,5,80,80,0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
  const ev = [];
  for (const line of lines) {
    for (const chunk of chunkWords(line.words)) {
      const upper = (s) => esc(s).toUpperCase();
      const cStart = chunk[0].start; const cEnd = Math.max(chunk[chunk.length - 1].end, cStart + 0.2);
      if (style === 'classic') {
        ev.push(`Dialogue: 0,${fmt(cStart)},${fmt(cEnd)},Cap,,0,0,0,,{\\fad(80,80)}${chunk.map((w) => upper(w.w)).join(' ')}`);
      } else if (style === 'karaoke') {
        const txt = chunk.map((w, i) => { const next = chunk[i + 1]; const dur = Math.max(1, Math.round(((next ? next.start : cEnd) - w.start) * 100)); return `{\\kf${dur}}${upper(w.w)}`; }).join(' ');
        ev.push(`Dialogue: 0,${fmt(cStart)},${fmt(cEnd)},Cap,,0,0,0,,{\\fad(60,60)}${txt}`);
      } else {
        chunk.forEach((w, i) => {
          const s = i === 0 ? cStart : w.start;
          const next = chunk[i + 1];
          const e = next ? next.start : cEnd;
          const txt = chunk.map((x, j) => (j === i ? `{\\c${acc}\\fscx118\\fscy118\\t(0,90,\\fscx108\\fscy108)}${upper(x.w)}{\\c&H00FFFFFF&\\fscx100\\fscy100}` : upper(x.w))).join(' ');
          ev.push(`Dialogue: 0,${fmt(s)},${fmt(Math.max(e, s + 0.08))},Cap,,0,0,0,,${txt}`);
        });
      }
    }
  }
  for (const t of texts) ev.push(textEvent(t, { width, height, fontSize }));
  return header + ev.join('\n') + '\n';
}

const bgr = (hex) => { const h = hex.replace('#', ''); return `&H00${h.slice(4, 6)}${h.slice(2, 4)}${h.slice(0, 2)}`.toUpperCase(); };

export const TEXT_SIZES = { small: 0.7, medium: 1, large: 1.45 };
export const TEXT_LOOKS = { outline: 'White text with a dark outline', box: 'Text on a dark box', plain: 'Text with a soft shadow' };

/** A title or note placed on the picture: { text, start, duration, y (0..1), size, look, color }. */
function textEvent(t, { width, height, fontSize }) {
  const size = Math.round(fontSize * (TEXT_SIZES[t.size] || 1));
  const perLine = Math.max(8, Math.floor((width * 0.84) / (size * 0.6)));
  const lines = String(t.text).split('\n').flatMap((l) => wrap(esc(l), perLine)).slice(0, 6);
  const look = t.look === 'box' ? `\\bord${Math.round(size * 0.22)}\\shad0\\3c&H101010&\\3a&H30&\\4a&HFF&` : t.look === 'plain' ? '\\bord0\\shad3' : `\\bord${Math.round(size * 0.08)}\\shad2`;
  const pos = `\\pos(${Math.round(width / 2)},${Math.round(height * Math.min(0.92, Math.max(0.06, t.y ?? 0.2)))})`;
  return `Dialogue: 1,${fmt(t.start)},${fmt(t.start + t.duration)},Text,,0,0,0,,{\\an5${pos}\\fs${size}\\c${bgr(t.color || '#FFFFFF')}&${look}\\fad(120,120)}${lines.join('\\N')}`;
}

/** Break text into lines of at most `max` characters at word boundaries. */
export function wrap(text, max) {
  const out = []; let line = '';
  for (const w of text.trim().split(/\s+/)) {
    if (line && line.length + 1 + w.length > max) { out.push(line); line = w; } else line = line ? `${line} ${w}` : w;
  }
  if (line) out.push(line);
  return out;
}

/** Give an edited caption text new word times, keeping the times of words that did not change. */
export function retime(words, text) {
  const next = String(text).split(/\s+/).filter(Boolean).slice(0, 200);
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
  return lines.flatMap((l) => chunkWords(l.words, 7, 38)).map((c, i) => `${i + 1}\n${t(c[0].start)} --> ${t(Math.max(c.at(-1).end, c[0].start + 0.2))}\n${c.map((w) => w.w).join(' ')}\n`).join('\n');
}
