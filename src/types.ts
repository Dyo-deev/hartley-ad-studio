export type Category =
  | 'Home & Living'
  | 'Fashion'
  | 'Beauty'
  | 'Personal Care'
  | 'Health'
  | 'Fitness'
  | 'Food & Drink'
  | 'Tech'
  | 'Accessories'
  | 'Pets'
  | 'Other';

export const CATEGORIES: Category[] = [
  'Home & Living',
  'Fashion',
  'Accessories',
  'Beauty',
  'Personal Care',
  'Health',
  'Fitness',
  'Food & Drink',
  'Tech',
  'Pets',
  'Other',
];

export const SENSITIVE_CATEGORIES: Category[] = ['Beauty', 'Personal Care', 'Health'];

export function isSensitiveCategory(category: string): boolean {
  return (SENSITIVE_CATEGORIES as string[]).includes(category);
}

export type ScriptStyle = 'show-and-tell' | 'three-reasons' | 'unboxing' | 'offer';

export type VisualMode = 'presenter' | 'use-real';

export type StepId = 'product' | 'presenter' | 'script' | 'prompts' | 'edit' | 'check';

export interface AssetRef {
  id: string;
  name: string;
  mime: string;
  size: number;
  width?: number;
  height?: number;
  duration?: number;
  posterId?: string | null;
}

export interface Product {
  name: string;
  category: Category | '';
  price: string;
  offer: string;
  features: string[];
  avoidClaims: string;
  photos: AssetRef[];
  realFootage: AssetRef[];
}

export interface Scene {
  id: string;
  beat: string;
  text: string;
  visualMode: VisualMode;
}

export type FootageSource = 'ai' | 'real';

export interface TimelineItem {
  id: string;
  assetId: string;
  name: string;
  mime: string;
  size: number;
  duration: number;
  trimStart: number;
  trimEnd: number;
  source: FootageSource;
  sceneId: string | null;
  posterId?: string | null;
  width?: number;
  height?: number;
}

export interface MusicState {
  assetId: string;
  name: string;
  mime: string;
  size: number;
  duration: number;
  volume: number;
}

export type CaptionBg = 'dark' | 'orange' | 'none';
export type CaptionPos = 'lower' | 'middle' | 'top';

export interface DesignOptions {
  captionsEnabled: boolean;
  captionSize: number;
  captionColor: string;
  captionBg: CaptionBg;
  captionPos: CaptionPos;
  ctaText: string;
}

export interface ExportInfo {
  signature: string;
  filename: string;
  bytes: number;
  duration: number;
  createdAt: string;
  width: number;
  height: number;
  mime: string;
}

export interface Project {
  schemaVersion: 1;
  id: string;
  createdAt: string;
  updatedAt: string;
  product: Product;
  style: ScriptStyle;
  scenes: Scene[];
  scriptGeneratedAt: string | null;
  timeline: TimelineItem[];
  music: MusicState | null;
  design: DesignOptions;
  exported: ExportInfo | null;
}

export interface PresenterRecord {
  id: 'hartley';
  blob: Blob;
  name: string;
  mime: string;
  size: number;
  width?: number;
  height?: number;
  updatedAt: string;
  source: 'starter' | 'upload';
}

export interface StoredMedia {
  key: string;
  projectId: string;
  assetId: string;
  blob: Blob;
  mime: string;
  name: string;
  size: number;
}

export interface ProductIssue {
  field: 'photos' | 'name' | 'category' | 'price' | 'offer' | 'features' | 'avoidClaims';
  message: string;
  step: StepId;
}

export interface ScriptIssue {
  sceneIndex?: number;
  message: string;
}
