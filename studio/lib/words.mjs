/**
 * Words on screen: how wide they are, where they join and where a caption breaks.
 * One rule for the render and for the preview in the browser (no Node features in this file).
 */

// Japanese and Chinese: letters that take two columns and are written without spaces between words.
const WIDE = /[\u2e80-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff01-\uff60\uffe0-\uffe6]/;
const KANA = /[\u3040-\u30ff]/;
const HIRAGANA = /^[\u3040-\u309f]/;
const MARK = /\p{M}/u; // accents and vowel signs that sit on another letter (Hindi)
const OPENING = /^[「『（〈《【“‘(\[]+$/;
const CLOSERS = '["\'”’»」』)）]*$';
const END = new RegExp(`[.!?…。！？।॥]${CLOSERS}`);
const PAUSE = new RegExp(`[,;:、，；：]${CLOSERS}`);

/** Size of the burned-in captions, in the units of the subtitle renderer for a picture 1080 pixels wide. */
export const CAPTION_SIZE = 104;
/** Titles: their size compared with the captions. */
export const TEXT_SIZES = { small: 0.7, medium: 1, large: 1.45 };
/** The letter height (one em) that the subtitle renderer makes of its size, per font: 1000 / (winAscent + winDescent) of the font file. */
export const EM = { latin: 0.5675, ja: 0.6906, zh: 0.6906 };
/** Width of one column of a title, as a part of the size. Measured: Poppins 0.31, in capitals 0.34 and at most 0.40 in real words; Hindi 0.37. */
const COLUMN = 0.4;

export const wide = (text) => WIDE.test(text);

/** Columns a text takes: two for a Japanese or Chinese letter (or `wideAs`), none for a mark on another letter. */
export function width(text, wideAs = 2) {
  let n = 0;
  for (const c of text) n += WIDE.test(c) ? wideAs : MARK.test(c) ? 0 : 1;
  return n;
}

/** Is there a space between these two words? */
export const spaced = (a, b) => !!a && !!b && !(WIDE.test(a[a.length - 1]) || WIDE.test(b[0]));

export const joinWords = (list) => list.reduce((s, w, i) => s + (i && spaced(list[i - 1], w) ? ' ' : '') + w, '');

/** Which letters a text is written in: 'ja', 'zh' or 'latin'. Chinese characters alone do not say which: the language of the video decides. */
export function scriptOf(text, language = '') {
  if (KANA.test(text)) return 'ja';
  if (WIDE.test(text)) return language.startsWith('ja') ? 'ja' : 'zh';
  return 'latin';
}

/** The words of a text. Japanese and Chinese have no spaces: their words are found with the dictionary of the system. */
export function splitWords(text, language = '') {
  const out = [];
  let held = '';
  const add = (w) => { out.push(held + w); held = ''; };
  for (const piece of String(text).split(/\s+/).filter(Boolean)) {
    if (!WIDE.test(piece) || typeof Intl === 'undefined' || !Intl.Segmenter) { add(piece); continue; }
    for (const { segment, isWordLike } of new Intl.Segmenter(scriptOf(piece, language), { granularity: 'word' }).segment(piece)) {
      if (isWordLike) add(segment);
      else if (OPENING.test(segment) || !out.length) held += segment; // an opening bracket belongs to the word after it
      else out[out.length - 1] += segment;
    }
  }
  if (held) { if (out.length) out[out.length - 1] += held; else out.push(held); }
  return out;
}

/** Japanese: an ending written in hiragana stays with the word before it, as long as the two fit on a line. */
function together(items, textOf, chars) {
  const groups = [];
  for (const it of items) {
    const last = groups[groups.length - 1];
    if (last && HIRAGANA.test(textOf(it)) && !END.test(textOf(last[last.length - 1])) && width(joinWords([...last, it].map(textOf))) <= chars) last.push(it);
    else groups.push([it]);
  }
  return groups;
}

/**
 * Split timed words into captions of up to `max` words and `chars` columns. A caption ends with its sentence, and at a comma
 * when it is already more than half full. Short Japanese and Chinese words count half.
 */
export function chunkWords(words, max = 4, chars = 22) {
  const chunks = [];
  let cur = []; let used = 0; let count = 0;
  const close = () => { if (cur.length) chunks.push(cur); cur = []; used = 0; count = 0; };
  for (const g of together(words, (w) => w.w, chars)) {
    const text = joinWords(g.map((w) => w.w));
    const units = g.reduce((n, w) => n + (WIDE.test(w.w) ? 0.5 : 1), 0);
    const gap = () => (cur.length && spaced(cur[cur.length - 1].w, g[0].w) ? 1 : 0);
    if (cur.length && (count + units > max || used + gap() + width(text) > chars)) close();
    used += gap() + width(text); count += units; cur.push(...g);
    const end = g[g.length - 1].w;
    if (END.test(end) || (PAUSE.test(end) && used >= chars * 0.6)) close();
  }
  close();
  return chunks;
}

/** Break a text into lines of at most `max` columns, between words. */
export function wrap(text, max, language = '', wideAs = 2) {
  const out = []; let line = [];
  for (const w of splitWords(text.trim(), language)) {
    if (line.length && width(joinWords([...line, w]), wideAs) > max) { out.push(joinWords(line)); line = [w]; } else line.push(w);
  }
  if (line.length) out.push(joinWords(line));
  return out;
}

/** The lines of a title: as many columns as fit on 84% of the picture at this size. The same in the preview and in the export. */
export function titleLines(text, size = 'medium', language = '') {
  const perLine = Math.max(8, Math.floor((0.84 * 1080) / (CAPTION_SIZE * (TEXT_SIZES[size] || 1) * COLUMN)));
  return String(text).split('\n').flatMap((line) => wrap(line, perLine, language, EM.ja / COLUMN)).slice(0, 6); // a Japanese or Chinese letter is exactly one em wide
}

/** Until when caption `k` stays: to the end of its last word, or to the next caption when that follows at once (nothing blinks in between). */
export function chunkEnd(chunks, k) {
  const end = Math.max(chunks[k][chunks[k].length - 1].end, chunks[k][0].start + 0.2);
  const next = chunks[k + 1]?.[0].start;
  return next !== undefined && next - end < 0.4 ? Math.max(next, chunks[k][0].start + 0.05) : end;
}
