import type { CaptionBg, CaptionPos, DesignOptions, ScriptStyle, StepId } from './types';

/** Locked into every Flow prompt. Do not edit without changing the reference image too. */
export const PRESENTER_DESCRIPTION =
  'adult British woman, mid-20s, long dark wavy hair, brown eyes, small gold hoops, brown ribbed top zipped up, warm and relaxed.';

export const PRESENTER_TRAITS = [
  'adult British woman',
  'mid-20s',
  'long dark wavy hair',
  'brown eyes',
  'small gold hoops',
  'brown ribbed top zipped up',
  'warm and relaxed',
];

export const TARGET_SCENE_SECONDS = 8;
export const MAX_SCENE_WORDS = 18;
export const SCENE_COUNT = 4;
export const OUTPUT_WIDTH = 1080;
export const OUTPUT_HEIGHT = 1920;
export const OUTPUT_FPS = 24;
export const MAX_PHOTOS = 5;
export const MIN_FEATURES = 3;
export const MAX_FEATURES = 5;
export const MAX_TIMELINE_CLIPS = 8;
export const MAX_REAL_FOOTAGE = 5;

export const LIMITS = {
  nameWords: 6,
  nameChars: 52,
  priceWords: 3,
  priceChars: 14,
  offerWords: 6,
  offerChars: 36,
  featureWords: 9,
  featureChars: 72,
  avoidChars: 240,
  ctaChars: 26,
} as const;

export const STEP_ORDER: StepId[] = ['product', 'presenter', 'script', 'prompts', 'edit', 'check'];

export const STEP_META: Record<StepId, { label: string; shortLabel: string; eyebrow: string; title: string; subtitle: string }> = {
  product: {
    label: 'Product',
    shortLabel: 'Product',
    eyebrow: 'Product',
    title: 'What are we selling?',
    subtitle: 'Add real product photos and the facts you want Hartley to say. Plain facts only — no made-up results.',
  },
  presenter: {
    label: 'Presenter',
    shortLabel: 'Presenter',
    eyebrow: 'Presenter',
    title: 'Meet Hartley',
    subtitle: 'Her look is locked once and reused in every prompt and every project on this device.',
  },
  script: {
    label: 'Script',
    shortLabel: 'Script',
    eyebrow: 'Script',
    title: 'Pick a style. Shape the words.',
    subtitle: 'Smart templates use only the facts you entered. Every scene is 8 seconds, with 18 spoken words at most.',
  },
  prompts: {
    label: 'Flow prompts',
    shortLabel: 'Prompts',
    eyebrow: 'Flow prompts',
    title: 'Copy. Paste into Google Flow. Generate.',
    subtitle: 'One detailed Veo 3.1 prompt per scene. Attach Hartley and your real product photo before you generate.',
  },
  edit: {
    label: 'Edit & export',
    shortLabel: 'Edit',
    eyebrow: 'Edit & export',
    title: 'Bring the clips together.',
    subtitle: 'Upload your Flow clips, reorder and trim them, add captions, music and the product card, then preview it live.',
  },
  check: {
    label: 'Final check',
    shortLabel: 'Check',
    eyebrow: 'Check before download',
    title: 'One last look before you post.',
    subtitle: 'Check the product, the claims and your TikTok disclosures. Then export your 1080 × 1920 MP4.',
  },
};

export const STYLES: Array<{
  id: ScriptStyle;
  name: string;
  tagline: string;
  description: string;
}> = [
  {
    id: 'show-and-tell',
    name: 'Show & tell',
    tagline: 'Friendly all-rounder',
    description: 'A warm intro, the key facts, then price and call to action.',
  },
  {
    id: 'three-reasons',
    name: '3 reasons',
    tagline: 'Listicle energy',
    description: 'Opens with three reasons to look closer, then lands the price.',
  },
  {
    id: 'unboxing',
    name: 'Unboxing',
    tagline: 'Reveal style',
    description: 'A relaxed “let’s unbox it” hook, with facts revealed step by step.',
  },
  {
    id: 'offer',
    name: 'Offer',
    tagline: 'Lead with the deal',
    description: 'Puts your offer up front and repeats it with the price at the end.',
  },
];

export const STYLE_LABELS: Record<ScriptStyle, string> = {
  'show-and-tell': 'Show & tell',
  'three-reasons': '3 reasons',
  unboxing: 'Unboxing',
  offer: 'Offer',
};

export const CAPTION_COLORS: Array<{ name: string; value: string }> = [
  { name: 'Cream', value: '#FFF7EC' },
  { name: 'White', value: '#FFFFFF' },
  { name: 'Butter', value: '#FFD166' },
  { name: 'Peach', value: '#FFB48A' },
];

export const CAPTION_BACKGROUNDS: Array<{ id: CaptionBg; label: string }> = [
  { id: 'dark', label: 'Dark glass' },
  { id: 'orange', label: 'Orange' },
  { id: 'none', label: 'No box' },
];

export const CAPTION_POSITIONS: Array<{ id: CaptionPos; label: string }> = [
  { id: 'lower', label: 'Lower' },
  { id: 'middle', label: 'Middle' },
  { id: 'top', label: 'Top' },
];

export const DEFAULT_DESIGN: DesignOptions = {
  captionsEnabled: true,
  captionSize: 54,
  captionColor: '#FFF7EC',
  captionBg: 'dark',
  captionPos: 'lower',
  ctaText: 'Tap the orange basket',
};

export const DEFAULT_CTA = 'Tap the orange basket';

export const TIKTOK_AI_STEPS = [
  'Open TikTok and start a new post with your exported video.',
  'On the post screen, tap More options (or Post settings).',
  'Turn on the AI-generated content setting.',
];

export const TIKTOK_COMMERCIAL_STEPS = [
  'On the post screen, open Content disclosure and ads (or More options → Content disclosure and ads).',
  'Turn on Disclose commercial content.',
  'Choose Your brand or Branded content, then tap Save.',
];

export const FLOW_URL = 'https://labs.google/flow';

export const AI_LABEL_TEXT = 'AI-generated';
