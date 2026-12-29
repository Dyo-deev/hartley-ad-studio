// Shapes returned by the studio engine (studio/server.mjs). Only fields the UI reads are listed.

export interface Capabilities {
  runtime: { checked: boolean; ok: boolean; detail: string; python?: string; ffmpeg?: string | null };
  planner: { llm: boolean; template: boolean };
  image: { available: boolean; identity: boolean; method: string; secondsPerImage: number | null };
  motion: { available: boolean; method: string };
  video: { available: boolean; fromPicture: boolean; smooth: boolean; upscale: boolean; reason: string; method: string; clipSeconds: number; measured: boolean };
  tts: { available: boolean; voices: number };
  asr: { available: boolean; language: string };
  music: { available: boolean; method: string; styles: string[] };
  sfx: { available: boolean; method: string; names: string[] };
  captions: { available: boolean };
  render: { available: boolean; presets: { id: string; label: string }[] };
  qc: { available: boolean };
  lipSync: { available: boolean; reason: string; method: string; secondsPerFrame: number };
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
  uploads: Record<AssetKind, number>;
}

export interface VoiceInfo { id: string; name: string; gender: string; accent: string; lang: string; english: boolean }
export interface ModeInfo { id: string; name: string; blurb: string; arc: string[]; sceneSec: number; music: string; grade: string; cameras: string[] }
export type VisualKind = 'ai-video' | 'photo-video' | 'camera-move' | 'upload';
export interface Choice { id: string; label: string; detail?: string }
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
  textLooks: Record<string, string>;
  textSizes: string[];
  videoQualities: (Choice & { width: number; height: number })[];
  videoKinds: (Choice & { id: VisualKind; real: boolean })[];
  visualPlans: Choice[];
  videoStyles: (Choice & { text: string })[];
  clipCameras: string[];
  maxCharacters: number;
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
  asset?: string | null;
  error?: string | null;
  /** The other computer that does this job, if it is not this one. */
  helper?: string | null;
}

export interface Helpers {
  enabled: boolean;
  listening: boolean;
  error: string | null;
  key: string | null;
  addresses: string[];
  helpers: { id: string; name: string; threads: number; can: string[]; factor: number; busy: string | null }[];
}

export interface Usage {
  cpuPercent: number | null;
  load: number[];
  memoryUsedMB: number;
  memoryAvailableMB: number;
  gpus: { name: string; vramMB: number; vramUsedMB: number }[];
  time: number;
  scheduler: { budgetMB: number; owners: Record<string, { rssMB: number }>; residentMB: number; running: Job[]; queued: Job[] };
  workers: Record<'py' | 'aux' | 'llm', { alive: boolean; rssMB: number }>;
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
  kind?: 'person' | 'animal';
  gender: 'female' | 'male';
  age?: number | null;
  appearance: string;
  wardrobe: string;
  voice: string;
  seed: number;
  reference: { image: string; embedding: string | null; source: string; versions: number } | null;
  referenceStale?: boolean;
  /** Why the face could not be learned the last time. */
  referenceProblem?: string | null;
}
export interface Location { id: string; name: string; description: string; lighting: string; timeOfDay: string; weather: string }
export interface ImageCheck { at: number; faces: number; sharpness: number; meanLuma: number; issues: string[] }
export interface Take { kind: VisualKind; raw: string; poster: string | null; seed: number; at: number; rawSeconds: number; width: number; height: number; prompt: string; motion: number | null; motionBeyondCamera: number | null; elapsed: number; picture: string | null }
export interface SceneMotion {
  kind: VisualKind; path: string; raw: string | null; poster: string | null; seconds: number; method: string; move?: string; stale: boolean; fitStale: boolean; covers?: boolean; speed?: number; smoothed?: boolean; upscaled?: boolean;
  width?: number; height?: number; motion?: number | null; motionBeyondCamera?: number | null; elapsed?: number; prompt?: string; seed?: number; versions: Take[];
  /** Lip-sync: the version with matched lips (none when it did not work) and the clip it was made from. */
  lips?: { path: string | null; from: string; voice: string; face: LipFace; frames?: number; faceHeight?: number; elapsed?: number; error?: string | null } | null;
}
export type LipFace = 'largest' | 'left' | 'right' | 'both';
export interface Scene {
  id: string;
  index: number;
  beat: string;
  narration: string;
  dialogue: { characterId: string; line: string }[];
  visual: string;
  action: string;
  videoPrompt: string;
  visualKind: VisualKind;
  seconds: number | null;
  upload: { path: string; poster: string | null; name: string; seconds: number; start: number; generated: boolean } | null;
  problem: { at: number; message: string } | null;
  locationId: string;
  characterIds: string[];
  shot: string;
  camera: string;
  lighting: string;
  sfx: string[];
  lipSync: boolean;
  lipFace: LipFace;
  seed: number;
  image: { path: string; prompt: string; seed: number; seconds: number; identityRefs: number; width: number; height: number; uploaded?: boolean; versions: { path: string; seed: number; at: number; check?: ImageCheck | null }[]; stale: boolean; check: ImageCheck | null } | null;
  motion: SceneMotion | null;
  audio: { voicePath: string | null; voiceSeconds: number; lead: number; sceneSeconds: number; words: { w: string; start: number; end: number }[]; aligned: boolean; alignCoverage?: number | null; heard?: string | null; stale?: boolean; sfxStale?: boolean; uploaded?: boolean; sfx: { name: string; path: string; seconds: number }[]; voice?: string; speed?: number } | null;
}
export interface Plan {
  planner: 'llm' | 'template' | 'manual';
  title: string;
  logline: string;
  mode: string;
  grade: string;
  music: { style: string; key: string | null; seed: number; path?: string; bpm?: number; method?: string; stale?: boolean; uploaded?: boolean; name?: string; seconds?: number };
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
  characters: { name: string; kind?: string; age?: number | null; appearance: string; wardrobe: string; gender: string }[];
  music: string | false | null;
  sfx: boolean;
  seed: number;
  quality: string;
  visuals: string;
  look: string;
  videoQuality: string;
  pace: 'economy' | 'natural';
  smooth: boolean;
  upscale: boolean;
  dialogue: boolean;
  conversation?: boolean;
}

export interface TlSettings {
  width: number; height: number; fps: number; grade: string; grain: number; loudness: number; music: boolean; sfx: boolean; captions: boolean;
  captionStyle: string; captionAccent: string; captionPosition: 'low' | 'middle' | 'top'; musicVolume: number; sfxVolume: number; voiceVolume: number; duck: boolean;
}
export interface VideoClip { id: string; sceneId: string; src: string | null; still: string | null; kind?: VisualKind | null; start: number; duration: number; trimIn: number; speed: number; grade: string | null; transitionIn: { type: string; duration: number } | null; userEdited?: boolean; effectiveTransition?: number }
export interface AudioClip { id: string; sceneId?: string; src: string; name?: string; offset?: number; start: number; duration: number; trimIn: number; volume: number; muted?: boolean }
export interface CaptionClip { id: string; sceneId: string; offset: number; start: number; words: { w: string; start: number; end: number }[]; enabled: boolean; userEdited?: boolean; text?: string; shift?: number }
export interface TextClip { id: string; text: string; sceneId: string | null; offset: number; start: number; duration: number; y: number; size: string; look: string; color: string }
export interface Timeline {
  version: number;
  duration: number;
  outdated?: boolean;
  settings: TlSettings;
  tracks: { video: VideoClip[]; voice: AudioClip[]; sfx: AudioClip[]; captions: CaptionClip[]; music: AudioClip[]; text: TextClip[] };
}

export interface QcCheck { id: string; name: string; status: 'pass' | 'warn' | 'fail' | 'n/a'; detail: string }
export interface QcScene { sceneId: string; index: number; frame: string; issues: { severity: 'warn' | 'fail'; text: string }[]; regenerate: boolean; measured: { faces: number; sharpness: number; meanLuma: number; faceSharpness: number | null; identity: number | null } }
export interface QcReport {
  at: number; file: string; verdict: string; score: number; checks: QcCheck[]; scenes: QcScene[]; regenerate: string[]; warnings: string[]; summary: string; disclaimer: string; renderId?: string; autoFixed?: string[];
}
export interface RenderInfo {
  id: string; path: string; poster?: string; preset: string; duration: number; createdAt: number; qc: { verdict: string; score: number } | null; made?: { aiVideo: number; stills: number; own: number };
  info: { duration: number; size: number; format: string; bitrate: number; video: { codec: string; profile?: string; width: number; height: number; fps: number; pixFmt: string; frames: number | null } | null; audio: { codec: string; sampleRate: number; channels: number } | null };
}
export interface Production {
  state: 'running' | 'done' | 'partial' | 'failed' | 'cancelled' | 'interrupted';
  stage: string;
  stageIndex: number;
  stages: string[];
  message: string;
  startedAt: number;
  finishedAt?: number;
  estimate?: number | null;
  failed?: { sceneId: string; index: number; message: string }[];
  error?: string | null;
}
export interface Todo { voices: number; characters: number; pictures: number; aiClips: number; moves: number; own: number; seconds: number }
export interface ClipPlan { frames: number; parts: number; drawnSeconds: number; speed: number; covers: boolean; seconds: number; quality: string; estimate: number; pending: boolean; lipsPending: boolean; lipSeconds: number | null }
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
  todo?: Todo | null;
  clipPlans?: Record<string, ClipPlan>;
}
export interface ProjectSummary { id: string; title: string; idea: string; mode: string; status: string; createdAt: number; updatedAt: number; scenes: number; thumbnail: string | null; render: { id: string; path: string; duration: number } | null; production?: Production['state'] | null }
export interface LibraryCharacter { id: string; name: string; role: string; gender: string; appearance: string; wardrobe: string; voice: string; savedAt: number; hasEmbedding: boolean }

export type AssetKind = 'video' | 'image' | 'audio';
export interface ClipRequest { prompt: string; quality: string; seconds: number; pace: 'economy' | 'natural'; style: string; camera: string; seed: number; smooth: boolean; upscale: boolean; picture: string | null; continueFrom: string | null; frames: number; parts: number; estimate: number }
export interface Asset {
  id: string; kind: AssetKind; name: string; source: 'generated' | 'uploaded'; status: 'queued' | 'working' | 'ready' | 'failed' | 'cancelled' | 'interrupted'; error?: string | null;
  createdAt: number; updatedAt: number; file?: string; raw?: string; thumb?: string | null; sound?: string | null; seconds?: number; rawSeconds?: number; width?: number; height?: number; fps?: number; sizeMB?: number;
  visualKind?: VisualKind; request?: ClipRequest;
  result?: { mode: string; model: string; drawn: string; elapsed: number; speed: number; smoothed: boolean; upscaled: boolean; motion: number | null; motionBeyondCamera: number | null; resumedPasses: number };
}
