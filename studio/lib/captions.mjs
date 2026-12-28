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
export function buildAss(lines, { style = 'word-pop', width = 1080, height = 1920, font = 'Poppins ExtraBold', fontSize = 78, accent = '#FFD400' } = {}) {
  const bgr = (hex) => { const h = hex.replace('#', ''); return `&H00${h.slice(4, 6)}${h.slice(2, 4)}${h.slice(0, 2)}`.toUpperCase(); };
  const acc = bgr(accent);
  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: ${width}
PlayResY: ${height}
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Cap,${font},${fontSize},&H00FFFFFF,${acc},&H00101010,&H80000000,0,0,0,0,100,100,0,0,1,7,2,2,90,90,${Math.round(height * 0.26)},1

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
  return header + ev.join('\n') + '\n';
}
