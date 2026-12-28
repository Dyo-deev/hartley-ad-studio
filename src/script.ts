import {
  LIMITS,
  MAX_FEATURES,
  MAX_SCENE_WORDS,
  MIN_FEATURES,
  SCENE_COUNT,
  STYLE_LABELS,
} from './constants';
import type { Product, ProductIssue, Scene, ScriptIssue, ScriptStyle } from './types';
import { countWords, uid } from './utils';

export interface ScriptResult {
  ok: boolean;
  scenes: Scene[];
  errors: string[];
  error: string;
}

function emptyResult(errors: string[]): ScriptResult {
  return { ok: false, scenes: [], errors, error: errors[0] || 'The script could not be built from these facts.' };
}

export function cleanFact(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.!;:,]+$/g, '')
    .trim();
}

/** Validate product fields. Photos are optional only for script-only helpers. */
export function validateProduct(product: Product, options: { requirePhotos?: boolean } = {}): ProductIssue[] {
  const requirePhotos = options.requirePhotos !== false;
  const issues: ProductIssue[] = [];

  if (requirePhotos && product.photos.length === 0) {
    issues.push({ field: 'photos', message: 'Add at least one real product photo.', step: 'product' });
  }
  if (product.photos.length > 5) {
    issues.push({ field: 'photos', message: 'Use no more than 5 product photos.', step: 'product' });
  }

  const name = product.name.trim();
  if (!name) {
    issues.push({ field: 'name', message: 'Add a product name.', step: 'product' });
  } else {
    if (countWords(name) > LIMITS.nameWords) {
      issues.push({ field: 'name', message: `Use ${LIMITS.nameWords} words or fewer for the product name.`, step: 'product' });
    }
    if (name.length > LIMITS.nameChars) {
      issues.push({ field: 'name', message: `Keep the product name to ${LIMITS.nameChars} characters or fewer.`, step: 'product' });
    }
  }

  if (!product.category) {
    issues.push({ field: 'category', message: 'Choose a product category.', step: 'product' });
  }

  const price = product.price.trim();
  if (!price) {
    issues.push({ field: 'price', message: 'Add the price, for example £18.', step: 'product' });
  } else if (countWords(price) > LIMITS.priceWords) {
    issues.push({ field: 'price', message: `Keep the price to ${LIMITS.priceWords} words or fewer.`, step: 'product' });
  }

  const offer = product.offer.trim();
  if (offer) {
    if (countWords(offer) > LIMITS.offerWords) {
      issues.push({ field: 'offer', message: `Keep the offer to ${LIMITS.offerWords} words or fewer so it fits the script.`, step: 'product' });
    }
    if (offer.length > LIMITS.offerChars) {
      issues.push({ field: 'offer', message: `Keep the offer to ${LIMITS.offerChars} characters or fewer.`, step: 'product' });
    }
  }

  const features = product.features.map((f) => f.trim());
  const filled = features.filter(Boolean).length;
  if (filled < MIN_FEATURES) {
    issues.push({
      field: 'features',
      message: `Add at least ${MIN_FEATURES} factual features. Each one must be true.`,
      step: 'product',
    });
  }
  if (features.length > MAX_FEATURES) {
    issues.push({ field: 'features', message: `Use no more than ${MAX_FEATURES} features.`, step: 'product' });
  }
  features.forEach((feature, index) => {
    if (!feature) {
      if (filled >= MIN_FEATURES) {
        issues.push({ field: 'features', message: `Fill in feature ${index + 1}, or remove the empty row.`, step: 'product' });
      }
      return;
    }
    if (countWords(feature) > LIMITS.featureWords) {
      issues.push({
        field: 'features',
        message: `Feature ${index + 1}: use ${LIMITS.featureWords} words or fewer so the scene stays within ${MAX_SCENE_WORDS} spoken words.`,
        step: 'product',
      });
    }
    if (feature.length > LIMITS.featureChars) {
      issues.push({
        field: 'features',
        message: `Feature ${index + 1}: keep it to ${LIMITS.featureChars} characters or fewer.`,
        step: 'product',
      });
    }
  });

  if (product.avoidClaims.length > LIMITS.avoidChars) {
    issues.push({ field: 'avoidClaims', message: `Keep claims to avoid under ${LIMITS.avoidChars} characters.`, step: 'product' });
  }

  return issues;
}

export function validateProductForScript(product: Product): ProductIssue[] {
  return validateProduct(product, { requirePhotos: false });
}

type PackConfig =
  | { type: 'lead'; leadA: string; leadB: string; adds: string[]; beats: [string, string] }
  | { type: 'perFeature'; labels: string[]; extras: string[]; beats: [string, string] };

const PACK_CONFIG: Record<ScriptStyle, PackConfig> = {
  'show-and-tell': {
    type: 'lead',
    leadA: 'First:',
    leadB: 'Next:',
    adds: ['Plus,', 'And,'],
    beats: ['First features', 'More features'],
  },
  'three-reasons': {
    type: 'perFeature',
    labels: ['Reason one:', 'Reason two:', 'Reason three:'],
    extras: ['Plus,', 'Also,'],
    beats: ['Reasons one & two', 'Reason three & more'],
  },
  unboxing: {
    type: 'lead',
    leadA: 'First look:',
    leadB: 'Next:',
    adds: ['Plus,', 'And,'],
    beats: ['First look', 'More features'],
  },
  offer: {
    type: 'lead',
    leadA: 'The details:',
    leadB: 'Plus:',
    adds: ['And,', 'Also,'],
    beats: ['The details', 'More features'],
  },
};

function featureChunk(facts: string[], style: ScriptStyle, part: 'A' | 'B', startIndex: number): string {
  const cfg = PACK_CONFIG[style];
  return facts
    .map((fact, localIndex) => {
      const globalIndex = startIndex + localIndex;
      let label: string;
      if (cfg.type === 'lead') {
        if (localIndex === 0) label = part === 'A' ? cfg.leadA : cfg.leadB;
        else label = cfg.adds[Math.min(localIndex - 1, cfg.adds.length - 1)];
      } else if (globalIndex < cfg.labels.length) {
        label = cfg.labels[globalIndex];
      } else {
        label = cfg.extras[Math.min(globalIndex - cfg.labels.length, cfg.extras.length - 1)];
      }
      const cleaned = cleanFact(fact);
      // After a joining word like "Plus," start with a lowercase letter (unless it looks like a brand or code).
      const value =
        label.endsWith(',') && /^[A-Z][a-z]+(?![A-Za-z])/.test(cleaned)
          ? cleaned.charAt(0).toLowerCase() + cleaned.slice(1)
          : cleaned;
      return `${label} ${value}.`;
    })
    .join(' ');
}

function hookLine(product: Product, style: ScriptStyle): string {
  const name = cleanFact(product.name);
  const offer = cleanFact(product.offer);
  switch (style) {
    case 'three-reasons':
      return `Three reasons to look at ${name}.`;
    case 'unboxing':
      return `Right, let's unbox ${name}.`;
    case 'offer':
      return offer
        ? `Right, you need to see ${name}. ${offer}.`
        : `Right, you need to see ${name}.`;
    case 'show-and-tell':
    default:
      return `Right, have a look at ${name}.`;
  }
}

function priceCtaLine(product: Product): string {
  const price = cleanFact(product.price);
  const offer = cleanFact(product.offer);
  let line = `It's ${price}.`;
  if (offer) line += ` Offer: ${offer}.`;
  line += ' Tap the orange basket to shop.';
  return line;
}

/**
 * Build a 4-scene script from the product facts only. No adjectives, stories,
 * reviews, outcomes or claims are added by the templates.
 */
export function generateScript(product: Product, style: ScriptStyle): ScriptResult {
  const productIssues = validateProductForScript(product);
  if (productIssues.length > 0) {
    const errors = productIssues.map((i) => i.message);
    return emptyResult(errors);
  }

  const features = product.features.map(cleanFact).filter(Boolean);
  // An empty row beyond the required three is allowed, but it is not a fact.
  const facts = features.slice(0, MAX_FEATURES);
  if (facts.length < MIN_FEATURES) {
    return emptyResult([`Add at least ${MIN_FEATURES} factual features.`]);
  }

  const hook = hookLine(product, style);
  const final = priceCtaLine(product);
  if (countWords(hook) > MAX_SCENE_WORDS) {
    return emptyResult([`The hook is ${countWords(hook)} words. Shorten the product name or offer to fit ${MAX_SCENE_WORDS} words.`]);
  }
  if (countWords(final) > MAX_SCENE_WORDS) {
    return emptyResult([`The price and call-to-action scene is ${countWords(final)} words. Shorten the price or offer to fit ${MAX_SCENE_WORDS} words.`]);
  }

  let best: { split: number; textA: string; textB: string; maxWords: number; diff: number } | null = null;
  for (let split = 1; split < facts.length; split += 1) {
    const textA = featureChunk(facts.slice(0, split), style, 'A', 0);
    const textB = featureChunk(facts.slice(split), style, 'B', split);
    const wordsA = countWords(textA);
    const wordsB = countWords(textB);
    if (wordsA > MAX_SCENE_WORDS || wordsB > MAX_SCENE_WORDS) continue;
    const candidate = {
      split,
      textA,
      textB,
      maxWords: Math.max(wordsA, wordsB),
      diff: Math.abs(wordsA - wordsB),
    };
    if (
      !best ||
      candidate.maxWords < best.maxWords ||
      (candidate.maxWords === best.maxWords && candidate.diff < best.diff)
    ) {
      best = candidate;
    }
  }

  if (!best) {
    return emptyResult([
      `These features are too long to fit two scenes of ${MAX_SCENE_WORDS} words each. Shorten a feature, or use fewer words, then build the script again.`,
    ]);
  }

  const cfg = PACK_CONFIG[style];
  const beatA = cfg.beats[0];
  const beatB = cfg.beats[1];
  const scenes: Scene[] = [
    { id: uid('scene'), beat: 'Hook', text: hook, visualMode: 'presenter' },
    { id: uid('scene'), beat: beatA, text: best.textA, visualMode: 'presenter' },
    { id: uid('scene'), beat: beatB, text: best.textB, visualMode: 'presenter' },
    { id: uid('scene'), beat: 'Price & CTA', text: final, visualMode: 'presenter' },
  ];

  return { ok: true, scenes, errors: [], error: '' };
}

/** Keeps timeline captions linked by scene position when a script is rebuilt. */
export function remapGeneratedScenes(nextScenes: Scene[], previousScenes: Scene[]): Scene[] {
  return nextScenes.map((scene, index) => ({
    ...scene,
    id: previousScenes[index]?.id ?? scene.id,
    visualMode: 'presenter',
  }));
}

const AVOID_PREFIXES = /^(?:do not say|don't say|never say|avoid saying|do not use|don't use|avoid|no|or|and)\s+/i;

/** Pull simple forbidden terms out of phrases like "Do not say handmade, leak-proof". */
export function parseAvoidTerms(text: string): string[] {
  const terms: string[] = [];
  const pieces = text.split(/[\n,;]+/);
  for (const raw of pieces) {
    let term = raw.trim();
    if (!term) continue;
    let previous = '';
    while (term !== previous) {
      previous = term;
      term = term.replace(AVOID_PREFIXES, '').trim();
    }
    term = term
      .replace(/^["'“”‘’]+|["'“”‘’.]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    const lower = term.toLowerCase();
    if (lower.length >= 3 && !terms.includes(lower)) terms.push(lower);
  }
  return terms;
}

export interface AvoidMatch {
  sceneIndex: number;
  sceneId: string;
  term: string;
}

export function findAvoidedClaims(product: Product, scenes: Scene[]): AvoidMatch[] {
  const terms = parseAvoidTerms(product.avoidClaims);
  if (terms.length === 0) return [];
  const matches: AvoidMatch[] = [];
  scenes.forEach((scene, sceneIndex) => {
    const haystack = scene.text.toLowerCase();
    for (const term of terms) {
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const pattern = new RegExp(`(^|[^a-z0-9])${escaped}($|[^a-z0-9])`, 'i');
      if (pattern.test(haystack)) {
        matches.push({ sceneIndex, sceneId: scene.id, term });
      }
    }
  });
  return matches;
}

export function validateScript(project: { scenes: Scene[]; product: Product }): ScriptIssue[] {
  const issues: ScriptIssue[] = [];
  const scenes = project.scenes;
  if (scenes.length < 3 || scenes.length > SCENE_COUNT) {
    issues.push({ message: 'The script must have 3 to 4 scenes.' });
  }
  scenes.forEach((scene, index) => {
    const words = countWords(scene.text);
    if (!scene.text.trim()) {
      issues.push({ sceneIndex: index, message: `Scene ${index + 1} is empty. Add a spoken line or rebuild the script.` });
    } else if (words > MAX_SCENE_WORDS) {
      issues.push({
        sceneIndex: index,
        message: `Scene ${index + 1} has ${words} spoken words. Remove ${words - MAX_SCENE_WORDS} to stay within ${MAX_SCENE_WORDS}.`,
      });
    }
  });
  for (const match of findAvoidedClaims(project.product, scenes)) {
    const term = match.term;
    issues.push({
      sceneIndex: match.sceneIndex,
      message: `Scene ${match.sceneIndex + 1} uses "${term}" from your claims to avoid list. Edit the line or fix the feature before continuing.`,
    });
  }
  return issues;
}

export function scriptStyleName(style: ScriptStyle): string {
  return STYLE_LABELS[style];
}
