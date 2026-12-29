"""Japanese and Chinese text to the sound symbols the voice model was trained on. (The general phonemiser reads alphabets,
and makes nonsense of these two languages.)

The symbol tables follow misaki (Apache-2.0), the front end of Kokoro. Readings come from Janome (Apache-2.0, with the
IPADIC dictionary) and pypinyin (MIT). The text is returned in pieces, so that every written word keeps its own sounds:
that is what gives captions their exact times."""
import re
import unicodedata

HAN = "\u3400-\u9fff\uf900-\ufaff\u3005\u3007"
KANA = "\u3041-\u309f\u30a0-\u30ff"
LATIN = "A-Za-z\u00c0-\u024f"
MARKS = {"。": ".", "．": ".", ".": ".", "、": ",", "，": ",", ",": ",", "！": "!", "!": "!", "？": "?", "?": "?", "：": ":", ":": ":", "；": ";", ";": ";", "…": "…", "⋯": "…",
         "—": "—", "―": "—", "～": "—", "〜": "—", "「": "“", "『": "“", "《": "“", "“": "“", "」": "”", "』": "”", "》": "”", "”": "”", "（": "(", "(": "(", "【": "(", "）": ")", ")": ")", "】": ")"}
OPENING = "“("


def _runs(text, own):
    """The text as runs of one kind: n(umber), o(wn script), l(atin) or m(arks and spaces)."""
    find = re.compile(rf"(?P<n>\d[\d,]*(?:\.\d+)?%?)|(?P<o>[{own}]+)|(?P<l>[{LATIN}][{LATIN}'’.&-]*(?:\s+[{LATIN}][{LATIN}'’.&-]*)*)|(?P<m>[^\d{own}{LATIN}]+)")
    return [(m.lastgroup, m.group(0)) for m in find.finditer(text)]


def _join(parts):
    """Pieces [(written, sounds, kind)] -> [(written, sounds)]: marks hang on the word they belong to."""
    out, w_before, s_before = [], "", ""
    for written, sounds, kind in parts:
        if kind == "m":
            for c in written:
                mark = MARKS.get(c)
                if mark is None:
                    continue  # spaces, and signs nobody says
                if mark in OPENING:
                    w_before, s_before = w_before + c, s_before + mark
                elif out:
                    out[-1] = (out[-1][0] + c, out[-1][1] + mark)
        elif sounds:
            out.append((w_before + written, s_before + sounds))
            w_before = s_before = ""
    return out


# ---------------------------------------------------------------------------------------------------------------- numbers

DIGITS = "零一二三四五六七八九"


def han_number(n):
    """1234 -> 一千二百三十四, the way it is said in Chinese."""
    n = int(n)
    if n == 0:
        return DIGITS[0]
    groups, out = [], ""
    while n:
        groups.append(n % 10000)
        n //= 10000
    for level in range(len(groups) - 1, -1, -1):
        g, part, gap = groups[level], "", False
        for k, unit in ((1000, "千"), (100, "百"), (10, "十"), (1, "")):
            d, g = divmod(g, k)
            if d:
                part += (DIGITS[0] if gap and part else "") + DIGITS[d] + unit
                gap = False
            else:
                gap = True
        if part:
            if out and groups[level] < 1000:
                out += DIGITS[0]
            out += part + ("", "万", "亿", "兆")[level]
    return out[1:] if out.startswith("一十") else out


def _number(written, japanese, year=False):
    """A number in figures, in the characters it is read as."""
    m = re.fullmatch(r"(\d[\d,]*)(\.\d+)?(%)?", written)
    whole, part, percent = m.group(1).replace(",", ""), m.group(2), m.group(3)
    if len(whole) > 16 or (year and not japanese and len(whole) == 4):
        words = "".join(DIGITS[int(d)] for d in whole)  # very long numbers and Chinese years are read figure by figure
    elif japanese:
        words = re.sub(r"(?<![二三四五六七八九])一(?=[十百]|千(?!万))", "", han_number(whole).replace("亿", "億").replace("零", "") or "零")
    else:
        words = han_number(whole)
    if part:
        words += "点" + "".join(DIGITS[int(d)] for d in part[1:])
    if percent:
        words = words + "パーセント" if japanese else "百分之" + words
    return words


# ---------------------------------------------------------------------------------------------------------------- Chinese

INITIALS = {"b": "p", "c": "ʦʰ", "ch": "ꭧʰ", "d": "t", "f": "f", "g": "k", "h": "x", "j": "ʨ", "k": "kʰ", "l": "l", "m": "m", "n": "n", "p": "pʰ", "q": "ʨʰ", "r": "ɻ", "s": "s", "sh": "ʂ",
            "t": "tʰ", "x": "ɕ", "z": "ʦ", "zh": "ꭧ", "": ""}
FINALS = {  # 0 is the place of the tone
    "a": "a0", "ai": "ai0", "an": "a0n", "ang": "a0ŋ", "ao": "au0", "e": "ɤ0", "ei": "ei0", "en": "ə0n", "eng": "ə0ŋ", "i": "i0", "ia": "ja0", "ian": "jɛ0n", "iang": "ja0ŋ", "iao": "jau0",
    "ie": "je0", "in": "i0n", "iou": "jou0", "ing": "i0ŋ", "iong": "jʊ0ŋ", "ong": "ʊ0ŋ", "ou": "ou0", "u": "u0", "uei": "wei0", "ua": "wa0", "uai": "wai0", "uan": "wa0n", "uen": "wə0n",
    "uang": "wa0ŋ", "ueng": "wə0ŋ", "uo": "wo0", "o": "wo0", "v": "y0", "ve": "ɥe0", "van": "ɥɛ0n", "vn": "y0n", "er": "ɚ0", "io": "jɔ0", "ê": "ɛ0", "m": "m0", "n": "n0", "ng": "ŋ0"}
TONES = {"1": "→", "2": "↗", "3": "↓", "4": "↘", "5": ""}
_jieba = None


def _syllable(initial, final):
    tone = final[-1:] if final[-1:].isdigit() else "5"
    body = final.rstrip("12345")
    shape = "ɨ0" if body == "i" and initial in ("zh", "ch", "sh", "r", "z", "c", "s") else "ɔ0" if body == "o" and not initial else FINALS.get(body)
    return "" if shape is None else INITIALS.get(initial, "") + shape.replace("0", TONES[tone])


def _chinese_word(word):
    from pypinyin import Style, lazy_pinyin
    opts = dict(strict=True, neutral_tone_with_five=True, errors="ignore")
    first = lazy_pinyin(word, style=Style.INITIALS, **opts)
    last = lazy_pinyin(word, style=Style.FINALS_TONE3, **opts)
    return "".join(_syllable(a, b) for a, b in zip(first, last))


def _chinese_cut(text):
    """Words of a Chinese text. The voice model heard a gap between words, not between characters."""
    global _jieba
    if _jieba is None:
        import logging
        import jieba
        jieba.setLogLevel(logging.WARNING)
        _jieba = jieba
    return _jieba.lcut(text, cut_all=False)


def chinese(text, latin):
    runs, parts = _runs(unicodedata.normalize("NFC", text), HAN), []
    for i, (kind, run) in enumerate(runs):
        if kind == "o":
            parts += [(w, _chinese_word(w), "o") for w in _chinese_cut(run)]
        elif kind == "n":
            year = i + 1 < len(runs) and runs[i + 1][1].startswith("年")
            parts.append((run, " ".join(filter(None, (_chinese_word(w) for w in _chinese_cut(_number(run, False, year))))), "n"))
        else:
            parts.append((run, latin(run) if kind == "l" else "", kind))
    return _join(parts)


# --------------------------------------------------------------------------------------------------------------- Japanese

ONE = dict(zip("アイウエオカガキギクグケゲコゴサザシジスズセゼソゾタダチヂツヅテデトドナニヌネノハバパヒビピフブプヘベペホボポマミムメモヤユヨラリルレロワヰヱヲヴァィゥェォャュョヮ", (
    "a i ɯ e o ka ɡa kʲi ɡʲi kɯ ɡɯ ke ɡe ko ɡo sa ʣa ɕi ʥi sɨ zɨ se ʣe so ʣo ta da ʨi ʥi ʦɨ zɨ te de to do na ɲi nɯ ne no ha ba pa çi bʲi pʲi ɸɯ bɯ pɯ he be pe ho bo po "
    "ma mʲi mɯ me mo ja jɯ jo ɾa ɾʲi ɾɯ ɾe ɾo βa i e o vɯ a i ɯ e o ja jɯ jo βa").split()))
SMALL = "ァィゥェォャュョヮ"
TWO = dict(zip("イェ ウィ ウェ ウォ キェ キャ キュ キョ ギャ ギュ ギョ クァ クィ クェ クォ グァ グィ グェ グォ シェ シャ シュ ショ ジェ ジャ ジュ ジョ チェ チャ チュ チョ ヂャ ヂュ ヂョ ツァ ツィ ツェ ツォ ティ テュ ディ デュ トゥ ドゥ "
               "ニェ ニャ ニュ ニョ ヒェ ヒャ ヒュ ヒョ ビャ ビュ ビョ ピャ ピュ ピョ ファ フィ フェ フォ フュ フョ ミャ ミュ ミョ リャ リュ リョ ヴァ ヴィ ヴェ ヴォ".split(), (
    "je βi βe βo kʲe kʲa kʲɨ kʲo ɡʲa ɡʲɨ ɡʲo kᵝa kᵝi kᵝe kᵝo ɡᵝa ɡᵝi ɡᵝe ɡᵝo ɕe ɕa ɕɨ ɕo ʥe ʥa ʥɨ ʥo ʨe ʨa ʨɨ ʨo ʥa ʥɨ ʥo ʦa ʦʲi ʦe ʦo tʲi tʲɨ dʲi dʲɨ tɯ dɯ "
    "ɲe ɲa ɲɨ ɲo çe ça çɨ ço bʲa bʲɨ bʲo pʲa pʲɨ pʲo ɸa ɸʲi ɸe ɸo ɸʲɨ ɸʲo mʲa mʲɨ mʲo ɾʲa ɾʲɨ ɾʲo va vʲi ve vo").split()))
# Numbers change their sound, or the sound of what they count.
PAIRS = {"四時": "ヨジ", "七時": "シチジ", "九時": "クジ", "一人": "ヒトリ", "二人": "フタリ", "四人": "ヨニン", "七人": "シチニン", "九人": "クニン", "四月": "シガツ", "七月": "シチガツ", "九月": "クガツ",
         "四年": "ヨネン", "三百": "サンビャク", "六百": "ロッピャク", "八百": "ハッピャク", "三千": "サンゼン", "八千": "ハッセン", "一分": "イップン", "三分": "サンプン", "六分": "ロップン", "十分": "ジュップン",
         "一歳": "イッサイ", "八歳": "ハッサイ", "十歳": "ジュッサイ", "一本": "イッポン", "三本": "サンボン", "六本": "ロッポン", "一回": "イッカイ", "六回": "ロッカイ", "十回": "ジュッカイ", "一日": "イチニチ"}
ENDINGS = ("助動詞", "動詞,接尾", "動詞,非自立", "形容詞,接尾", "形容詞,非自立")
_janome = None


def _kana(word):
    """A word in katakana as sound symbols."""
    out, i = [], 0
    while i < len(word):
        two, one = word[i:i + 2], word[i]
        if two in TWO:
            out.append(TWO[two])
            i += 2
        elif len(two) == 2 and two[1] in SMALL and one in ONE and one not in SMALL:
            out.append(ONE[one][:-1] + ONE[two[1]])
            i += 2
        else:
            out.append({"ッ": "ʔ", "ー": "ː", "ン": "N"}.get(one) or ONE.get(one, ""))
            i += 1
    text = "".join(out).lstrip("ː").rstrip("ʔ")
    for find, sound in ((r"N(?=[mpb])", "m"), (r"N(?=[kɡ])", "ŋ"), (r"N(?=[ɲʨʥ])", "ɲ"), (r"N(?=[ntdɾzʣʦ])", "n"), (r"N", "ɴ")):
        text = re.sub(find, sound, text)
    return text


def _japanese_words(text):
    """[(start, end, reading in katakana)] for the words of a text. Endings of verbs belong to the word before them."""
    global _janome
    if _janome is None:
        from janome.tokenizer import Tokenizer
        _janome = Tokenizer()
    tokens = [[t.surface, t.phonetic if t.phonetic != "*" else "".join(chr(ord(c) + 96) if "ぁ" <= c <= "ゖ" else c for c in t.surface), t.part_of_speech] for t in _janome.tokenize(text)]
    for a, b in zip(tokens, tokens[1:]):
        if a[0] + b[0] in PAIRS and a[1]:
            a[1], b[1], b[2] = PAIRS[a[0] + b[0]], "", "joined"
        if b[0] == "う" and b[2].startswith("助動詞"):
            b[1] = "ー"  # 行きましょう ends in a long o
    words, at = [], 0
    for surface, reading, kind in tokens:
        if words and (kind == "joined" or kind.startswith(ENDINGS) or ",接続助詞" in kind or (",接尾" in kind and "助数詞" not in kind)):
            words[-1] = (words[-1][0], at + len(surface), words[-1][2] + reading)
        else:
            words.append((at, at + len(surface), reading))
        at += len(surface)
    return words


def japanese(text, latin):
    runs, parts, i = _runs(unicodedata.normalize("NFKC", text), HAN + KANA), [], 0
    while i < len(runs):
        if runs[i][0] in "lm":
            parts.append((runs[i][1], latin(runs[i][1]) if runs[i][0] == "l" else "", runs[i][0]))
            i += 1
            continue
        said, owner = "", []  # figures and the words around them are read together, so that 4時 is "yoji"
        while i < len(runs) and runs[i][0] in "no":
            piece = _number(runs[i][1], True) if runs[i][0] == "n" else runs[i][1]
            owner += [i if runs[i][0] == "n" else None] * len(piece)
            said += piece
            i += 1
        last = None  # the figure the piece before belongs to
        for start, end, reading in _japanese_words(said):
            written, seen = "", []
            for k in range(start, end):
                if owner[k] is None:
                    written += said[k]
                elif owner[k] not in seen:
                    seen.append(owner[k])
                    written += "" if owner[k] == last else runs[owner[k]][1]
            sounds = _kana(reading)
            if seen and seen[0] == last and parts:  # the same figure goes on: one piece
                parts[-1] = (parts[-1][0] + written, " ".join(filter(None, (parts[-1][1], sounds))), "o")
            else:
                parts.append((written, sounds, "o"))
            last = owner[end - 1]
    return _join(parts)


def parts(text, lang, latin):
    """[(written, sounds)] for this text, or None when the general phonemiser reads the language. `latin(words)` says English words."""
    if lang == "cmn":
        return chinese(text, latin)
    if lang == "ja":
        return japanese(text, latin)
    return None
