/** Types of words.mjs for the interface. */
export const CAPTION_SIZE: number;
export const TEXT_SIZES: Record<string, number>;
export const EM: Record<'latin' | 'ja' | 'zh', number>;
export function wide(text: string): boolean;
export function width(text: string, wideAs?: number): number;
export function spaced(a: string, b: string): boolean;
export function joinWords(list: string[]): string;
export function scriptOf(text: string, language?: string): 'ja' | 'zh' | 'latin';
export function splitWords(text: string, language?: string): string[];
export function chunkWords<T extends { w: string }>(words: T[], max?: number, chars?: number): T[][];
export function wrap(text: string, max: number, language?: string, wideAs?: number): string[];
export function titleLines(text: string, size?: string, language?: string): string[];
export function chunkEnd<T extends { start: number; end: number }>(chunks: T[][], k: number): number;
