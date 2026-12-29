/**
 * Who a character is, said the way picture and video models understand it. These models do not know names, and they draw a
 * young woman unless sex and age are stated plainly and first. So both are fields of their own, not words in a description.
 */
const clean = (s, max) => String(s ?? '').replace(/\s+/g, ' ').replace(/[\u0000-\u001f]/g, '').trim().slice(0, max);
export const KINDS = ['person', 'animal'];
/** In one video. A single picture holds two of them. */
export const MOST_CHARACTERS = 6;

const DECADES = { twenties: 2, thirties: 3, forties: 4, fifties: 5, sixties: 6, seventies: 7, eighties: 8, nineties: 9 };
const PART = { early: 2, mid: 5, late: 8 };
/** The age somebody wrote into a description: "60 years old", "in her late 40s", "elderly". Null when there is none. */
export function ageIn(text) {
  const t = String(text || '').toLowerCase();
  let m = /\b(\d{1,3})[\s-]*(?:years?|yrs?|y\/o)\b/.exec(t) || /\baged?\s+(\d{1,2})\b/.exec(t) || /^\s*(\d{1,2})\s*(?:,|$)/.exec(t);
  if (m && Number(m[1]) <= 110) return Number(m[1]);
  m = /(?:^\s*|\bin (?:his|her|their) )(?:(early|mid|late)[\s-]*)?([2-9])0\s*['’]?s\b(?!\s+(?:style|look|fashion|hair))/.exec(t);
  if (m) return Number(m[2]) * 10 + (PART[m[1]] ?? 4);
  m = new RegExp(`\\b(?:(early|mid|late)[\\s-]*)?(${Object.keys(DECADES).join('|')})\\b`).exec(t);
  if (m) return DECADES[m[2]] * 10 + (PART[m[1]] ?? 4);
  if (/\b(elderly|old (?:man|woman|lady)|grandfather|grandmother|grandpa|grandma|pensioner)\b/.test(t)) return 74;
  if (/\bmiddle[\s-]aged\b/.test(t)) return 50;
  if (/\byoung (?:man|woman|adult)\b/.test(t)) return 26;
  if (/\bteen(?:age|aged|ager)?\b/.test(t)) return 16;
  return null;
}

const ANIMAL = /\b(dog|puppy|cat|kitten|horse|foal|pony|donkey|cow|calf|bull|goat|sheep|lamb|pig|piglet|rabbit|hare|fox|wolf|bear|lion|lioness|tiger|leopard|cheetah|elephant|giraffe|zebra|monkey|gorilla|panda|koala|kangaroo|deer|stag|fawn|moose|squirrel|hedgehog|badger|otter|beaver|seal|mouse|hamster|parrot|owl|eagle|falcon|raven|crow|robin|sparrow|pigeon|seagull|gull|penguin|duck|goose|swan|chicken|rooster|hen|flamingo|bird|shark|whale|dolphin|octopus|fish|turtle|tortoise|snake|lizard|crocodile|frog|spider|bee|butterfly|dinosaur|dragon|robot|alien|creature|monster)\b/i;

const HUMAN = /\b(hair|haired|beard|moustache|freckles|wrinkles|wrinkled|skin|glasses|shirt|blouse|dress|apron|jacket|sweater|jumper|cardigan|suit|trousers|jeans|skirt|boots|shoes|hat|cap|scarf|uniform)\b/i;
/** The small language model sometimes calls a baker an "animal". Somebody with a shirt and no species is a person. */
export const mistaken = (c) => c?.kind === 'animal' && !ANIMAL.test(`${c.role} ${c.appearance} ${c.name}`) && HUMAN.test(`${c.appearance} ${c.wardrobe}`);

/** One clean record from whatever the writer, the author or an older project provides. */
export function person(input = {}) {
  const appearance = clean(input.appearance, 220);
  const age = input.age === null || input.age === undefined || input.age === '' ? NaN : Math.round(Number(input.age));
  return {
    name: clean(input.name, 40), role: clean(input.role, 60), kind: input.kind === 'animal' ? 'animal' : 'person', gender: input.gender === 'male' ? 'male' : 'female',
    age: input.kind === 'animal' ? null : age >= 0 && age <= 110 ? age : ageIn(appearance), appearance, wardrobe: clean(input.wardrobe, 120),
  };
}

/** One plain word for this character: "old man", "girl", "dog". */
export function noun(c) {
  if (c.kind === 'animal') return (ANIMAL.exec(`${c.role} ${c.appearance} ${c.name}`)?.[1] || 'animal').toLowerCase();
  const age = c.age ?? ageIn(c.appearance);
  const [grown, child] = c.gender === 'male' ? ['man', 'boy'] : ['woman', 'girl'];
  if (age === null) return grown;
  if (age < 2) return `baby ${child}`;
  if (age < 13) return child;
  if (age < 18) return `teenage ${child}`;
  if (age < 36) return `young ${grown}`;
  if (age < 45) return grown;
  return `${age < 60 ? 'middle-aged' : 'old'} ${grown}`;
}

/** "an old man, 72 years old". */
export function describe(c) {
  const n = noun(c); const age = c.kind === 'animal' ? null : c.age ?? ageIn(c.appearance);
  return `${/^[aeiou]/.test(n) ? 'an' : 'a'} ${n}${age ? `, ${age} years old` : ''}`;
}

/** Everybody in a picture. Two people get fixed places: the first one is on the left (the picture model gives each half its face). */
export const describeAll = (list) => (list.length === 2 ? `${describe(list[0])}, on the left, and ${describe(list[1])}, on the right` : list.map(describe).join(' and '));
/** Where the mouth of a speaker is: with two people in the picture it depends on their places. */
export const sideOf = (ids, speaker) => (ids.length === 2 && ids.includes(speaker) ? (ids[0] === speaker ? 'left' : 'right') : 'largest');

/** Whose mouth has to move in a scene with these lines. Two people who both speak take turns. */
export function mouthOf(ids, dialogue) {
  const speakers = [...new Set(dialogue.map((d) => d.characterId))].filter((id) => ids.includes(id));
  return ids.length !== 2 || !speakers.length ? 'largest' : speakers.length === 2 ? 'both' : sideOf(ids, speakers[0]);
}

const OVER = /\b(aprons?|overalls|dungarees|waistcoat|gilet|braces|suspenders|high-vis vest)\b/i;
const SHIRT = /\b(t?-?shirt|tee|blouse|dress|sweater|jumper|pullover|cardigan|hoodie|sweatshirt|jacket|coat|top|uniform|robe|kimono|tunic|turtleneck|polo|suit|gown|sari|whites|fleece|knit)\b/i;
/** An apron and nothing else is drawn on bare skin. */
const dressed = (c) => (OVER.test(c.wardrobe) && !SHIRT.test(`${c.appearance} ${c.wardrobe}`) ? `${c.wardrobe}, over a plain long-sleeved shirt` : c.wardrobe);

/** Hair, face and clothes, without repeating the age. */
export function looks(c) {
  const bare = c.appearance.replace(/^\s*(?:(?:in (?:his|her|their) )?(?:early|mid|late)?[\s-]*)?\d{1,3}(?:\s*['’]?s\b|[\s-]*(?:years?|yrs?)(?:[\s-]*old)?)?\s*(?:,|$)\s*/i, '');
  const looksOnly = c.wardrobe ? bare.split(/,\s*/).filter((t) => !/^(?:(?:he|she|they)\s+)?(?:wears?|wearing|dressed)\b/i.test(t)).join(', ') : bare; // the clothes are said once, not twice
  return [looksOnly, c.wardrobe && `${c.kind === 'animal' ? 'with' : 'wearing'} ${(c.kind === 'animal' ? c.wardrobe : dressed(c)).replace(/^(?:wearing|with)\s+/i, '')}`].filter(Boolean).join(', ');
}

/** The same text without names: "Elias waves to Mia" becomes "the old man waves to the girl". */
export function withoutNames(text, characters) {
  const used = new Map(); let out = String(text || '');
  for (const c of characters) {
    const n = noun(c); const seen = used.get(n) || 0; used.set(n, seen + 1);
    const label = `the ${seen ? 'other ' : ''}${n}`;
    const first = c.name.split(' ')[0];
    for (const name of new Set([c.name, ...(first.length > 2 && !/^(the|old|young|little|big|mr|mrs|ms|dr)$/i.test(first) ? [first] : [])])) {
      if (name.length < 2) continue;
      out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])(?:the\\s+)?${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'gu'), label);
    }
  }
  return out;
}

/** What must not appear, so that the picture model does not fall back to its favourite face. */
export function against(characters) {
  const people = characters.filter((c) => c.kind !== 'animal');
  if (!people.length || people.length < characters.length) return '';
  const out = [];
  if (people.every((c) => c.gender === 'male')) out.push('woman', 'girl', 'female', 'makeup', 'lipstick'); else if (people.every((c) => c.gender !== 'male')) out.push('man', 'male', 'beard');
  const ages = people.map((c) => c.age ?? ageIn(c.appearance)).filter((a) => a !== null);
  if (ages.length === people.length) { if (ages.every((a) => a >= 45)) out.push('young'); else if (ages.every((a) => a >= 18 && a < 40)) out.push('old', 'child'); else if (ages.every((a) => a < 13)) out.push('adult', 'old'); }
  return out.join(', ');
}
