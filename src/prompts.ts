import { PRESENTER_DESCRIPTION, TARGET_SCENE_SECONDS } from './constants';
import type { Product, Project, Scene, ScriptStyle } from './types';
import { isSensitiveCategory } from './types';

export const ATTACH_REMINDER =
  "Attach Hartley's reference image and your real product photo before you generate each clip.";

const COMMON_STYLE = [
  'Natural blinking, breathing, small pauses and relaxed, unhurried gestures.',
  'Accurate lip sync, realistic skin texture, natural pores, correct hands with five fingers, natural nails.',
  'No on-screen text, no captions, no subtitles, no logos, no watermarks, no stickers, no UI.',
  'No music, no sound effects, no extra voices, no robotic voice.',
  'No extra people or pets.',
].join(' ');

const CTA_ACTION =
  "Look into the lens with a warm smile and keep the product steady in clear view. On the words 'tap the orange basket', make one small, relaxed tap gesture with your free hand toward the lower-right corner of the frame, then return your hand and finish with a friendly smile. Do not point at anything on screen. Keep the delivery natural and unhurried.";

const ACTIONS: Record<ScriptStyle, string[]> = {
  'show-and-tell': [
    'Open with a warm, friendly smile straight to camera. Lift the product into a clear chest-height show-and-tell position, front facing the lens. Pause for a tiny beat, then say the hook naturally as if talking to a friend. Keep your eyes mostly on the lens.',
    'Start with a small nod and a relaxed open-hand gesture on the first point. Keep the product steady in clear view beside your chest. Glance at it briefly on the first fact, then look back to the lens. Small natural pause before the next point.',
    'Shift your weight slightly and use one relaxed hand gesture to introduce the next detail. Turn the product a little so the real details from the photo are visible, then hold it still. Warm eye contact and a small smile as you finish the line.',
    CTA_ACTION,
  ],
  'three-reasons': [
    "Lean in slightly with a warm smile and hold the product in clear view beside your face. Say the hook in a bright, friendly tone and give a small nod on 'three reasons'. Keep your free hand relaxed in frame.",
    'Use one relaxed open-hand gesture as you give the reasons, keeping the product steady in the other hand. Small natural pause between the reasons. Warm eye contact with the lens, like you are explaining it to a friend.',
    'Continue with a small hand gesture and gently turn the product so its real details are visible. Pause briefly before the last point, then smile and look back to the lens.',
    CTA_ACTION,
  ],
  unboxing: [
    "Bring the product up into frame with both hands in a relaxed reveal, as if you have just lifted it from beside you. Smile warmly at the camera before the line, then hold the product clearly at chest height. Do not show the product being used.",
    'Hold the product steady and turn it slowly to show the real details from the photo. Use a small open-hand gesture on the first feature. Glance at the product for a moment, then return your eyes to the lens.',
    'Rest the product in one hand and gesture naturally with the other as you give the next detail. A small smile and a natural pause before the final phrase. Keep the product clear and uncovered.',
    CTA_ACTION,
  ],
  offer: [
    "Lean in slightly with lively, friendly energy and hold the product beside your face so it is clearly visible. Smile before the line. On the offer, give a small nod and keep the delivery warm, not shouty.",
    'Use a relaxed open-hand gesture to introduce the details while holding the product steady in clear view. Glance at the product briefly on the first fact, then look back to the lens with a warm expression.',
    'Continue with a small relaxed hand gesture, keeping the product still and clearly visible. Small natural pause, then a warm smile as you finish the line.',
    CTA_ACTION,
  ],
};

export function isScenePromptBlocked(product: Pick<Product, 'category'>, scene: Pick<Scene, 'visualMode'>): boolean {
  return isSensitiveCategory(product.category) && scene.visualMode === 'use-real';
}

export function sceneAction(style: ScriptStyle, sceneIndex: number): string {
  const actions = ACTIONS[style] || ACTIONS['show-and-tell'];
  if (sceneIndex >= actions.length - 1) return CTA_ACTION;
  return actions[Math.max(0, sceneIndex)] || actions[0];
}

/**
 * Build one detailed Veo 3.1 prompt. Returns null when the category rules block
 * an AI scene (Beauty, Personal Care, Health + marked as showing use or effects).
 */
export function buildScenePrompt(project: Project, scene: Scene, sceneIndex: number): string | null {
  if (isScenePromptBlocked(project.product, scene)) return null;

  const product = project.product;
  const sensitive = isSensitiveCategory(product.category);
  const name = product.name.trim() || 'the product';
  const category = product.category || 'product';
  const price = product.price.trim() || 'as entered';
  const offer = product.offer.trim();
  const photoName = product.photos[0]?.name || 'the real product photo';
  const facts = product.features.map((f) => f.trim()).filter(Boolean).join('; ') || 'only the facts provided by the seller';
  const avoid =
    product.avoidClaims.trim().replace(/[.\s]+$/g, '') ||
    'unverified claims, personal experience, reviews, results, before/after comparisons, guarantees, or any fact not listed here';

  const compliance = sensitive
    ? 'COMPLIANCE LOCK (Beauty / Personal Care / Health): Do not show the product being applied, used, worn on skin, ingested, or producing any effect. Keep it closed, sealed and completely unused, exactly as shown in the photo. No demonstrations, no results, no before/after. Only Hartley talks about the listed facts.'
    : 'PRODUCT USE: Keep the product as a clean show-and-tell prop only. Do not show it being used, consumed, applied, worn or producing any result or effect. Only Hartley talks about the listed facts.';

  const action = sceneAction(project.style, sceneIndex);
  const dialogue = scene.text.trim();

  return [
    `FORMAT: Vertical 9:16, 8 seconds, one continuous take. Handheld front-camera phone look — eye-level selfie framing, medium close-up, natural slight hand sway, true-to-life phone colours, mild grain. No cuts, no zoom, no overlays.`,
    '',
    `PRESENTER (LOCK): Use the attached Hartley reference image. ${PRESENTER_DESCRIPTION} Same face, hair, body and outfit as the reference in every scene. Casual, warm delivery in a soft Northern English accent.`,
    '',
    `SETTING (LOCK): Cosy lived-in British bedroom, soft overcast window light, a radiator under the window, warm neutral bedding and lived-in wooden furniture. Same room, same window, same light and same corner in every scene. No other people.`,
    '',
    `PRODUCT (LOCK): ${name} (${category}). Price: ${price}.${offer ? ` Offer: ${offer}.` : ''} Product packaging, colour and size must exactly match the photo attached as a reference. Do not redesign, recolour, resize, crop or add logos. If packaging is not visible in the photo, do not invent packaging.`,
    `ALLOWED FACTS (do not add any other product claim): ${facts}.`,
    compliance,
    '',
    `PERFORMANCE (0–8 seconds): ${action}`,
    `Throughout: look into the lens as if talking to a friend. ${COMMON_STYLE}`,
    '',
    `DIALOGUE (say exactly this, word for word, with accurate lip sync and a soft Northern English accent, casual and warm): "${dialogue}"`,
    '',
    'CAMERA & LIGHT: Handheld front-camera phone look, natural micro-movement, medium close-up, Hartley\'s face and the product both clearly visible. Soft overcast daylight from the window, no harsh shadows, no ring light, no colour grading.',
    '',
    'AUDIO: Clean spoken dialogue and quiet room tone only. No music, no captions, no sound effects, no voiceover, no robotic voice.',
    '',
    `DO NOT: No on-screen text, no captions, no subtitles, no logos, no watermarks, no stickers, no UI. No music. No extra people or pets. No personal stories, reviews, results, before/after comparisons, guarantees or claims that are not in the allowed facts. Claims to avoid (never say or imply any of these): ${avoid}.`,
    '',
    `REFERENCES (required): Attach Hartley's reference image AND the real product photo (${photoName}) to this generation. Keep both attached for this scene.`,
  ].join('\n');
}

export interface PromptItem {
  scene: Scene;
  index: number;
  prompt: string | null;
  blocked: boolean;
}

export function buildPromptItems(project: Project): PromptItem[] {
  return project.scenes.map((scene, index) => {
    const blocked = isScenePromptBlocked(project.product, scene);
    return {
      scene,
      index,
      blocked,
      prompt: blocked ? null : buildScenePrompt(project, scene, index),
    };
  });
}

export function buildAllPromptsText(project: Project): string {
  const items = buildPromptItems(project);
  return items
    .map((item) => {
      if (item.blocked) {
        return `SCENE ${item.index + 1} — ${item.scene.beat.toUpperCase()} (AI prompt blocked — use real footage)\n[No AI prompt. This scene shows product use or effects, so Beauty / Personal Care / Health rules require your real footage.]`;
      }
      return `SCENE ${item.index + 1} — ${item.scene.beat.toUpperCase()} (${TARGET_SCENE_SECONDS} seconds)\n\n${item.prompt}`;
    })
    .join('\n\n' + '—'.repeat(24) + '\n\n');
}
