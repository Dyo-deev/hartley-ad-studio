// Shapes returned by the studio engine (studio/server.mjs). Only fields the UI reads are listed.

export interface Capabilities {
  runtime: { checked: boolean; ok: boolean; detail: string; python?: string; ffmpeg?: string | null };
  planner: { llm: boolean; template: boolean };
  image: { available: boolean; identity: boolean; method: string; secondsPerImage: number | null };
  motion: { available: boolean; method: string };
  video: { available: boolean; reason: string };
  tts: { available: boolean; voices: number };
  asr: { available: boolean; language: string };
  music: { available: boolean; method: string; styles: string[] };
  sfx: { available: boolean; method: string; names: string[] };
  captions: { available: boolean };
  render: { available: boolean; presets: { id: string; label: string }[] };
  qc: { available: boolean };
  lipSync: { available: boolean; reason: string };
}

export interface Hardware {
  platform: string;
  cpu: { model: string; threads: number; limit: number; avx2: boolean; avx512: boolean };
  memory: { totalMB: number; limitMB: number; availableMB: number; swapMB: number };
  gpus: { vendor: string; name: string; vramMB: number; vramUsedMB: number }[];
  cuda: boolean;
  disk: { freeGB: number; totalGB: number } | null;
}

export interface SystemInfo {
  version: string;
  country: string;
  countryNote: string | null;
  hardware: Hardware;
  budgetMB: number;
  capabilities: Capabilities;
  home: string;
}

export interface VoiceInfo { id: string; name: string; gender: string; accent: string; lang: string; english: boolean }
export interface ModeInfo { id: string; name: string; blurb: string; arc: string[]; sceneSec: number; music: string; grade: string; cameras: string[] }
export interface Options {
  modes: ModeInfo[];
  languages: { id: string; name: string }[];
  voices: VoiceInfo[];
  sfx: string[];
  musicStyles: string[];
  cameraMoves: string[];
  shots: string[];
  times: string[];
  weather: string[];
  grades: string[];
  captionStyles: Record<string, string>;
  transitions: string[];
  presets: { id: string; label: string }[];
  qualities: { id: string; label: string }[];
}

export interface Job {
  id: string;
  kind: string;
  label: string;
  owner: string;
  needMB: number;
  heavy: boolean;
  state: 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
  waiting: string | null;
  pct: number;
  message: string;
  createdAt: number;
  startedAt: number | null;
  finishedAt?: number;
  project: string | null;
  error?: string | null;
}

export interface Usage {
  cpuPercent: number | null;
  load: number[];
  memoryUsedMB: number;
  memoryAvailableMB: number;
  gpus: { name: string; vramMB: number; vramUsedMB: number }[];
  time: number;
  scheduler: { budgetMB: number; owners: Record<string, { rssMB: number }>; residentMB: number; running: Job[]; queued: Job[] };
  workers: { py: { alive: boolean; rssMB: number }; llm: { alive: boolean; rssMB: number } };
}

export interface License { id: string; name: string; url: string; commercialUse: boolean | 'restricted'; note: string }
export interface ModelInfo {
  id: string;
  name: string;
  role: string;
  group: string;
  summary: string;
  license: License;
  source: { type: string; repo: string; url: string };
  requires?: { ramMB?: number; gpu?: boolean; note?: string };
  limits: string;
  experimental: boolean;
  essential: boolean;
  integration: 'implemented' | 'catalogued';
  status: 'not-installed' | 'installing' | 'installed' | 'verified' | 'blocked' | 'not-integrated';
  sizeMB: number;
  available: boolean;
  reason?: string;
  verified?: { at: string; method?: string } | null;
  progress?: { pct: number; message: string } | null;
}

export interface Character {
  id: string;
  name: string;
  role: string;
  gender: 'female' | 'male';
  appearance: string;
  wardrobe: string;
  voice: string;
  seed: number;
  reference: { image: string; embedding: string | null; source: string; versions: number } | null;
  referenceStale?: boolean;
}
export interface Location { id: string; name: string; description: string; lighting: string; timeOfDay: string; weather: string }
export interface ImageCheck { at: number; faces: number; sharpness: number; meanLuma: number; issues: string[] }
export interface Scene {
  id: string;
  index: number;
  beat: string;
  narration: string;
  dialogue: { characterId: string; line: string }[];
  visual: string;
  locationId: string;
  characterIds: string[];
  shot: string;
  camera: string;
  lighting: string;
  sfx: string[];
  seed: number;
  image: { path: string; prompt: string; seed: number; seconds: number; identityRefs: number; width: number; height: number; versions: { path: string; seed: number; at: number }[]; stale: boolean; check: ImageCheck | null } | null;
  motion: { path: string; move: string; seconds: number; method: string; stale: boolean } | null;
  audio: { voicePath: string | null; voiceSeconds: number; lead: number; sceneSeconds: number; words: { w: string; start: number; end: number }[]; aligned: boolean; alignCoverage?: number | null; heard?: string | null; stale?: boolean; sfxStale?: boolean; sfx: { name: string; path: string; seconds: number }[]; voice?: string; speed?: number } | null;
}
export interface Plan {
  planner: 'llm' | 'template';
  title: string;
  logline: string;
  mode: string;
  grade: string;
  music: { style: string; key: string | null; seed: number; path?: string; bpm?: number; method?: string; stale?: boolean };
  characters: Character[];
  locations: Location[];
  scenes: Scene[];
}

export interface Brief {
  idea: string;
  mode: string;
  language: string;
  durationSec: number;
  voice: string;
  speed: number;
  script: string;
  style: string;
  captions: boolean;
  captionStyle: string;
  characters: { name: string; appearance: string; wardrobe: string; gender: string }[];
  music: string | false | null;
  sfx: boolean;
  seed: number;
  quality: string;
}

export interface TlSettings {
  width: number; height: number; fps: number; grade: string; grain: number; loudness: number; music: boolean; sfx: boolean; captions: boolean;
  captionStyle: string; captionAccent: string; musicVolume: number; sfxVolume: number; voiceVolume: number; duck: boolean;
}
export interface VideoClip { id: string; sceneId: string; src: string | null; still: string | null; start: number; duration: number; trimIn: number; speed: number; grade: string | null; transitionIn: { type: string; duration: number } | null; userEdited?: boolean; effectiveTransition?: number }
export interface AudioClip { id: string; sceneId?: string; src: string; name?: string; offset?: number; start: number; duration: number; trimIn: number; volume: number; muted?: boolean }
export interface CaptionClip { id: string; sceneId: string; offset: number; start: number; words: { w: string; start: number; end: number }[]; enabled: boolean }
export interface Timeline {
  version: number;
  duration: number;
  settings: TlSettings;
  tracks: { video: VideoClip[]; voice: AudioClip[]; sfx: AudioClip[]; captions: CaptionClip[]; music: AudioClip[] };
}

export interface QcCheck { id: string; name: string; status: 'pass' | 'warn' | 'fail' | 'n/a'; detail: string }
export interface QcScene { sceneId: string; index: number; frame: string; issues: { severity: 'warn' | 'fail'; text: string }[]; regenerate: boolean; measured: { faces: number; sharpness: number; meanLuma: number; faceSharpness: number | null; identity: number | null } }
export interface QcReport {
  at: number; file: string; verdict: string; score: number; checks: QcCheck[]; scenes: QcScene[]; regenerate: string[]; warnings: string[]; summary: string; disclaimer: string; renderId?: string; autoFixed?: string[];
}
export interface RenderInfo {
  id: string; path: string; preset: string; duration: number; createdAt: number; qc: { verdict: string; score: number } | null;
  info: { duration: number; size: number; format: string; bitrate: number; video: { codec: string; profile?: string; width: number; height: number; fps: number; pixFmt: string; frames: number | null } | null; audio: { codec: string; sampleRate: number; channels: number } | null };
}
export interface Production {
  state: 'running' | 'done' | 'failed' | 'cancelled' | 'interrupted';
  stage: string;
  stageIndex: number;
  stages: string[];
  message: string;
  startedAt: number;
  error?: string | null;
}
export interface Project {
  id: string;
  status: 'draft' | 'planned' | 'assembled' | 'rendered';
  createdAt: number;
  updatedAt: number;
  brief: Brief;
  plan: Plan | null;
  timeline: Timeline | null;
  renders: RenderInfo[];
  qc: QcReport | null;
  history: { at: number; event: string; detail?: string }[];
  production?: Production;
  producing?: boolean;
  sizeMB?: number;
}
export interface ProjectSummary { id: string; title: string; idea: string; mode: string; status: string; createdAt: number; updatedAt: number; scenes: number; thumbnail: string | null; render: { id: string; path: string; duration: number } | null }
export interface LibraryCharacter { id: string; name: string; role: string; gender: string; appearance: string; wardrobe: string; voice: string; savedAt: number; hasEmbedding: boolean }
