/** Captions in languages with and without spaces: one rule for breaking, joining, fonts and timing. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CAPTION_FONTS, buildAss, buildSrt, fontModelsFor, fontsNeeded, retime } from '../lib/captions.mjs';
import { IMPLEMENTED } from '../lib/registry.mjs';
import { spreadWords } from '../lib/stages/sound.mjs';
import { CAPTION_SIZE, EM, chunkEnd, chunkWords, joinWords, scriptOf, splitWords, titleLines, width, wrap } from '../lib/words.mjs';

const timed = (list) => list.map((w, i) => ({ w, start: i * 0.4, end: i * 0.4 + 0.38 }));
const shown = (chunks) => chunks.map((c) => joinWords(c.map((w) => w.w)));
const JA = ['今日', 'は、', 'パン', 'を', '焼き', 'ましょう。', 'おいしい', 'パン', 'が', 'できました。'];
const ZH = ['今天', '我们', '一起', '烤', '面包', '吧。', '这个', '面包', '非常', '好吃，', '我', '很', '喜欢。'];

test('words: Japanese and Chinese join without spaces, and a mixed line keeps the spaces of its Latin words', () => {
  assert.equal(joinWords(['今日', 'は、', 'パン']), '今日は、パン');
  assert.equal(joinWords(['Fresh', 'bread,', 'every', 'day.']), 'Fresh bread, every day.');
  assert.equal(joinWords(['我', '买', '了', 'iPhone', '手机']), '我买了iPhone手机');
  assert.equal(joinWords(['आज', 'हम']), 'आज हम');
  assert.equal(width('パン'), 4); assert.equal(width('bread'), 5);
  assert.equal(width('नमस्ते'), 4, 'vowel signs sit on their letter');
  assert.equal(scriptOf('漢字', 'ja'), 'ja'); assert.equal(scriptOf('汉字', 'cmn'), 'zh'); assert.equal(scriptOf('カタカナ', 'en-gb'), 'ja'); assert.equal(scriptOf('Bread'), 'latin'); assert.equal(scriptOf('रोटी', 'hi'), 'latin');
});

test('words: captions break at the end of a sentence in every language and never wider than the screen', () => {
  assert.deepEqual(shown(chunkWords(timed(JA))), ['今日は、パンを', '焼きましょう。', 'おいしい', 'パンができました。']);
  assert.deepEqual(shown(chunkWords(timed(ZH))), ['今天我们一起烤面包吧。', '这个面包非常好吃，', '我很喜欢。']);
  assert.deepEqual(shown(chunkWords(timed('आज हम साथ में रोटी बनाएँगे। यह बहुत स्वादिष्ट है।'.split(' ')))), ['आज हम साथ में', 'रोटी बनाएँगे।', 'यह बहुत स्वादिष्ट है।']);
  assert.deepEqual(shown(chunkWords(timed('In the quiet morning, the baker opens the door. "Is it ready?" Almost, she says.'.split(' ')))), ['In the quiet morning,', 'the baker opens the', 'door.', '"Is it ready?"', 'Almost, she says.']);
  for (const list of [JA, ZH]) assert.ok(chunkWords(timed(list)).every((c) => width(joinWords(c.map((w) => w.w))) <= 22));
  const long = chunkWords(timed(['食べ', 'させ', 'られ', 'ませ', 'ん', 'でし', 'た', 'けれど', 'も']));
  assert.ok(long.length > 1 && long.every((c) => width(joinWords(c.map((w) => w.w))) <= 22), 'a long chain of endings is still cut');
  assert.equal(chunkWords(timed(JA)).flat().length, JA.length, 'no word is lost');
});

test('words: a text without spaces is cut into words; a title wraps by its width', () => {
  assert.deepEqual(splitWords('Hello world, it works!'), ['Hello', 'world,', 'it', 'works!']);
  const ja = splitWords('今日は、パンを焼きましょう。「おいしい」と言った。', 'ja');
  assert.equal(ja.join(''), '今日は、パンを焼きましょう。「おいしい」と言った。');
  assert.ok(ja.length >= 8 && ja.every((w) => !/^[、。」]/.test(w)), `marks stay with the word before them: ${ja}`);
  assert.ok(ja.includes('「おいしい」'), 'an opening bracket belongs to the word after it');
  const zh = splitWords('今天我们一起烤面包吧。', 'cmn');
  assert.ok(zh.length >= 4 && zh.join('') === '今天我们一起烤面包吧。');
  assert.deepEqual(wrap('a long title for a small box', 10), ['a long', 'title for', 'a small', 'box']);
  const lines = wrap('今日はパンを焼きましょう。おいしいパンができました。', 16, 'ja');
  assert.ok(lines.length >= 3 && lines.every((l) => width(l) <= 16) && lines.join('') === '今日はパンを焼きましょう。おいしいパンができました。');
  const spread = spreadWords('今日はパンを焼きます。', 4, 'ja');
  assert.ok(spread.length >= 4 && spread.at(-1).end === 4 && spread.every((w, i) => !i || w.start >= spread[i - 1].start));
});

test('captions: Japanese and Chinese are burned in with their own font and without spaces; subtitles too', () => {
  for (const [list, language, family] of [[JA, 'ja', 'Noto Sans JP'], [ZH, 'cmn', 'Noto Sans SC']]) {
    const lines = [{ words: timed(list) }];
    for (const style of ['word-pop', 'karaoke', 'classic']) {
      const ass = buildAss(lines, { style, language });
      assert.match(ass, new RegExp(`Style: Cap,${family},${CAPTION_SIZE},[^\\n]*,-1,0,0,0,100,100`), `${language} ${style}: bold ${family}`);
      const events = ass.split('\n').filter((l) => l.startsWith('Dialogue:'));
      assert.ok(events.length && events.every((l) => !l.split(',,').pop().replace(/\{[^}]*\}/g, '').includes(' ')), `${language} ${style}: no spaces between the words`);
    }
    assert.deepEqual(fontsNeeded(lines, [], language), [language === 'ja' ? 'ja' : 'zh']);
    assert.ok(!buildSrt(lines).split('\n').filter((l) => /[\u3040-\u9fff]/.test(l)).some((l) => l.includes(' ')));
  }
  const en = buildAss([{ words: timed(['Fresh', 'bread']) }], { texts: [{ text: '毎朝七時に開店します', start: 0, duration: 2, y: 0.2 }, { text: 'Open at 7', start: 0, duration: 2, y: 0.4 }], language: 'en-gb' });
  assert.match(en, new RegExp(`Style: Cap,Poppins ExtraBold,${CAPTION_SIZE},[^\\n]*,0,0,0,0,100,100`));
  assert.match(en, /\\fnNoto Sans JP\\b1[^\n]*毎朝七時に開店します/, 'a Japanese title in an English video gets the Japanese font');
  assert.ok(/Dialogue: 1,[^\n]*Open at 7/.test(en) && !/\\fn[^\n]*Open at 7/.test(en));
  assert.deepEqual(fontsNeeded([{ words: timed(['Fresh']) }], [{ text: '毎朝のパン' }, { text: 'Open' }], 'en-gb').sort(), ['ja', 'latin']);
  assert.deepEqual(fontsNeeded([], [{ text: '毎朝' }], 'en-gb'), ['zh'], 'Chinese characters alone: the language of the video decides, and Chinese is the wider set');
  assert.deepEqual(fontModelsFor('ja'), ['font-poppins', 'font-noto-cjk']); assert.deepEqual(fontModelsFor('hi'), ['font-poppins']);
  for (const f of Object.values(CAPTION_FONTS)) assert.ok(IMPLEMENTED.find((m) => m.id === f.model)?.files.some((x) => x.path === f.file), `${f.file} is a registered download`);
});

test('captions: an edited Japanese caption keeps the times of the words that stay', () => {
  const words = [['今日', 0, 0.4], ['は、', 0.4, 0.6], ['パン', 0.7, 1.1], ['を', 1.1, 1.2], ['焼き', 1.3, 1.6], ['ます。', 1.6, 2]].map(([w, start, end]) => ({ w, start, end }));
  const r = retime(words, '今日は、ケーキを焼きます。', 'ja');
  assert.equal(joinWords(r.map((w) => w.w)), '今日は、ケーキを焼きます。');
  assert.equal(r[0].start, 0); assert.equal(r.at(-1).end, 2);
  assert.ok(r.every((w, i) => w.end >= w.start && (!i || w.start >= r[i - 1].start - 1e-6)), 'times still run forward');
  const cake = r.find((w) => w.w.startsWith('ケーキ'));
  assert.ok(cake && cake.start >= 0.6 - 1e-6 && cake.end <= 1.3 + 1e-6, `the new word takes the place of the old one: ${JSON.stringify(cake)}`);
});

test('captions: nothing blinks between two phrases that follow each other, and a pause still clears the screen', () => {
  const words = [['Fresh', 0, 0.3], ['bread.', 0.35, 0.8], ['Every', 0.88, 1.1], ['day.', 1.15, 1.5], ['Come', 2.4, 2.6], ['in.', 2.65, 2.9]].map(([w, start, end]) => ({ w, start, end }));
  const chunks = chunkWords(words);
  assert.deepEqual(chunks.map((c) => c.length), [2, 2, 2]);
  assert.equal(chunkEnd(chunks, 0), 0.88, 'stays until the next phrase starts');
  assert.equal(chunkEnd(chunks, 1), 1.5, 'a real pause: gone with its last word');
  assert.equal(chunkEnd(chunks, 2), 2.9);
  const events = buildAss([{ words }], { style: 'classic' }).split('\n').filter((l) => l.startsWith('Dialogue:')).map((l) => l.split(',').slice(1, 3));
  assert.deepEqual(events, [['0:00:00.00', '0:00:00.88'], ['0:00:00.88', '0:00:01.50'], ['0:00:02.40', '0:00:02.90']]);
  assert.match(buildSrt([{ words }]), /^1\n00:00:00,000 --> 00:00:00,880\nFresh bread\.\n\n2\n00:00:00,880 --> 00:00:01,500\nEvery day\.\n\n3\n00:00:02,400 --> 00:00:02,900\nCome in\.\n$/);
});

test('captions: the preview and the export use one size and the same line breaks for titles', () => {
  assert.equal(CAPTION_SIZE, 104);
  assert.ok(Math.abs(EM.latin - 1000 / (1135 + 627)) < 1e-3 && Math.abs(EM.ja - 1000 / (1160 + 288)) < 1e-3, 'the letter height comes from the tables of the font files');
  const ass = buildAss([], { texts: [{ text: 'Fresh bread every morning at seven, come in', start: 0, duration: 2, y: 0.2, size: 'medium' }, { text: 'Big\nnews', start: 0, duration: 2, y: 0.5, size: 'large' }] });
  const drawn = ass.split('\n').filter((l) => l.startsWith('Dialogue: 1')).map((l) => l.split('}').pop());
  assert.deepEqual(drawn, [titleLines('Fresh bread every morning at seven, come in', 'medium').join('\\N'), 'Big\\Nnews']);
  const [medium, large] = ['medium', 'large'].map((size) => titleLines('Fresh bread every morning at seven, come in', size));
  assert.ok(large.length > medium.length && medium.every((l) => l.length <= 21) && large.every((l) => l.length <= 14), `bigger letters, shorter lines: ${JSON.stringify([medium, large])}`);
  assert.deepEqual(titleLines('毎朝七時に開店します', 'medium', 'ja'), ['毎朝七時に開店します'], 'ten Japanese letters are 718 of 1080 pixels wide: one line');
  assert.ok(titleLines('毎朝七時に開店します。焼きたてのパンをどうぞ。', 'medium', 'ja').every((l) => [...l].length <= 12));
  assert.match(ass, /\\fs104[^\n]*Fresh/); assert.match(ass, /\\fs151[^\n]*Big/);
});
