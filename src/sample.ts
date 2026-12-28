import { DEFAULT_DESIGN, SCENE_COUNT } from './constants';
import { deleteProject, putMedia, putPresenter } from './db';
import { storeAssetBlob, analyzeAudio, analyzeImage, analyzeVideo } from './media';
import { generateScript } from './script';
import type { AssetRef, MusicState, PresenterRecord, Product, Project, TimelineItem } from './types';
import { publicUrl, roundTo, uid } from './utils';

export const SAMPLE_PRODUCT_FACTS: Omit<Product, 'photos' | 'realFootage'> = {
  name: 'Terra Ribbed Stoneware Mug',
  category: 'Home & Living',
  price: '£18',
  offer: '2 for £30',
  features: [
    '350 ml stoneware mug',
    'Microwave and dishwasher safe',
    'Ribbed glaze with warm terracotta finish',
    'Wide, easy-grip handle',
  ],
  avoidClaims: 'Do not say handmade, leak-proof, or that it keeps drinks hot for hours.',
};

export function createBlankProduct(): Product {
  return {
    name: '',
    category: '',
    price: '',
    offer: '',
    features: ['', '', ''],
    avoidClaims: '',
    photos: [],
    realFootage: [],
  };
}

export function createBlankProject(): Project {
  const now = new Date().toISOString();
  return {
    schemaVersion: 1,
    id: uid('project'),
    createdAt: now,
    updatedAt: now,
    product: createBlankProduct(),
    style: 'show-and-tell',
    scenes: [],
    scriptGeneratedAt: null,
    timeline: [],
    music: null,
    design: { ...DEFAULT_DESIGN },
    exported: null,
  };
}

async function fetchSampleBlob(path: string): Promise<Blob> {
  const url = publicUrl(path);
  let response: Response;
  try {
    response = await fetch(url);
  } catch {
    throw new Error('The sample files could not be downloaded. Check your connection, then try again.');
  }
  if (!response.ok) {
    throw new Error('The sample files are missing. Reload the page, then try again.');
  }
  return response.blob();
}

async function storeSampleImage(projectId: string, path: string, name: string): Promise<AssetRef> {
  const blob = await fetchSampleBlob(path);
  const meta = await analyzeImage(blob);
  const assetId = uid('photo');
  const mime = blob.type || 'image/jpeg';
  await storeAssetBlob(projectId, assetId, blob, name, mime);
  return { id: assetId, name, mime, size: blob.size, width: meta.width, height: meta.height };
}

/** Install the bundled starter portrait once, if this device has no saved reference yet. */
export async function installStarterPresenter(): Promise<PresenterRecord | null> {
  try {
    const blob = await fetchSampleBlob('sample/presenter.jpg');
    const meta = await analyzeImage(blob);
    const record: PresenterRecord = {
      id: 'hartley',
      blob,
      name: 'hartley-reference.jpg',
      mime: blob.type || 'image/jpeg',
      size: blob.size,
      width: meta.width,
      height: meta.height,
      updatedAt: new Date().toISOString(),
      source: 'starter',
    };
    await putPresenter(record);
    return record;
  } catch {
    return null;
  }
}

/** Build a complete sample project with assets so every step can be tried immediately. */
export async function createSampleProject(): Promise<Project> {
  const now = new Date().toISOString();
  const projectId = uid('project');

  try {
    // Product
    const photo1 = await storeSampleImage(projectId, 'sample/mug-1.jpg', 'terra-mug-front.jpg');
    const photo2 = await storeSampleImage(projectId, 'sample/mug-2.jpg', 'terra-mug-kitchen.jpg');
    const product: Product = {
      ...SAMPLE_PRODUCT_FACTS,
      features: [...SAMPLE_PRODUCT_FACTS.features],
      photos: [photo1, photo2],
      realFootage: [],
    };

    // Script (4 scenes, 8 seconds each)
    const script = generateScript(product, 'show-and-tell');
    if (!script.ok) {
      throw new Error(script.error || 'The sample script could not be built.');
    }
    const scenes = script.scenes.slice(0, SCENE_COUNT);

    // Demo clips: 9:16 motion clips made from stills, for testing the editor + export.
    const timeline: TimelineItem[] = [];
    const clipNames = ['Demo clip 1 - Hook.mp4', 'Demo clip 2 - Features.mp4', 'Demo clip 3 - More features.mp4', 'Demo clip 4 - Price and CTA.mp4'];
    for (let index = 0; index < 4; index += 1) {
      const blob = await fetchSampleBlob(`sample/clip-${index + 1}.mp4`);
      const meta = await analyzeVideo(blob, `Sample clip ${index + 1}`);
      const assetId = uid('clip');
      await storeAssetBlob(projectId, assetId, blob, clipNames[index], blob.type || 'video/mp4');
      let posterId: string | null = null;
      if (meta.posterBlob) {
        posterId = `${assetId}_poster`;
        await storeAssetBlob(projectId, posterId, meta.posterBlob, `${clipNames[index]} poster.jpg`, 'image/jpeg');
      }
      const duration = roundTo(meta.duration, 2);
      timeline.push({
        id: uid('item'),
        assetId,
        name: clipNames[index],
        mime: blob.type || 'video/mp4',
        size: blob.size,
        duration,
        trimStart: 0,
        trimEnd: duration,
        source: 'ai',
        sceneId: scenes[index]?.id ?? null,
        posterId,
        width: meta.width,
        height: meta.height,
      });
    }

    // Optional music
    let music: MusicState | null = null;
    try {
      const musicBlob = await fetchSampleBlob('sample/sample-music.mp3');
      const meta = await analyzeAudio(musicBlob);
      const assetId = uid('music');
      await storeAssetBlob(projectId, assetId, musicBlob, 'Hartley demo beat.mp3', musicBlob.type || 'audio/mpeg');
      music = {
        assetId,
        name: 'Hartley demo beat.mp3',
        mime: musicBlob.type || 'audio/mpeg',
        size: musicBlob.size,
        duration: roundTo(meta.duration, 2),
        volume: 0.28,
      };
    } catch {
      music = null;
    }

    const project: Project = {
      schemaVersion: 1,
      id: projectId,
      createdAt: now,
      updatedAt: now,
      product,
      style: 'show-and-tell',
      scenes,
      scriptGeneratedAt: now,
      timeline,
      music,
      design: { ...DEFAULT_DESIGN },
      exported: null,
    };
    return project;
  } catch (error) {
    // Remove any partial sample media if something went wrong.
    try {
      await deleteProject(projectId);
    } catch {
      // Ignore cleanup failure.
    }
    throw error;
  }
}

/** Used by tests and demos: copy a small binary into a project. */
export async function putRawAsset(projectId: string, assetId: string, blob: Blob, name: string): Promise<string> {
  await putMedia(projectId, assetId, blob, name, blob.type);
  return assetId;
}
