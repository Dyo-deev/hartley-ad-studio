/** Project storage: one folder per project (project.json + assets/). Atomic writes, path-safe asset access. */
import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, normalize, relative, resolve, sep } from 'node:path';

const rid = (p) => `${p}_${randomBytes(4).toString('hex')}`;
const VERSION = 2;

/** Projects made before scenes could hold generated video: fill in what was added since, keep everything else. */
export function upgrade(p) {
  if ((p.version || 1) >= VERSION) return p;
  p.brief = { visuals: 'camera-move', look: 'cinematic', videoQuality: 'standard', quality: 'standard', pace: 'economy', smooth: true, upscale: false, dialogue: false, ...p.brief };
  for (const s of p.plan?.scenes || []) {
    Object.assign(s, { action: '', videoPrompt: '', visualKind: 'camera-move', seconds: null, upload: null, problem: null, dialogue: [], lipSync: false, lipFace: 'largest', ...s });
    if (s.motion && !s.motion.kind) s.motion = { kind: 'camera-move', raw: null, poster: s.image?.path || null, fitStale: false, covers: true, versions: [], ...s.motion };
  }
  if (p.timeline) { p.timeline.tracks.text ||= []; p.timeline.settings.captionPosition ||= 'low'; }
  p.renders ||= [];
  p.version = VERSION;
  return p;
}

export class Store {
  constructor(dataDir) {
    this.dir = join(dataDir, 'projects');
    this.libDir = join(dataDir, 'library', 'characters');
    mkdirSync(this.dir, { recursive: true });
    mkdirSync(this.libDir, { recursive: true });
    this.cache = new Map();
    this.timers = new Map();
  }

  root(id) {
    if (!/^p_[a-f0-9]{8}$/.test(id)) throw Object.assign(new Error('Invalid project id.'), { status: 400 });
    return join(this.dir, id);
  }

  /** Resolve a path inside a project's folder, refusing anything that escapes it. */
  assetPath(id, rel) {
    const base = resolve(this.root(id));
    const full = resolve(base, normalize(rel).replace(/^([/\\])+/, ''));
    if (full !== base && !full.startsWith(base + sep)) throw Object.assign(new Error('Invalid asset path.'), { status: 400 });
    return full;
  }
  relPath(id, full) { return relative(this.root(id), full).split(sep).join('/'); }

  list() {
    const out = [];
    for (const name of readdirSync(this.dir)) {
      if (!/^p_[a-f0-9]{8}$/.test(name)) continue;
      try {
        const p = this.get(name);
        const rendered = p.renders?.[0];
        out.push({ id: p.id, title: p.plan?.title || p.brief.idea.slice(0, 60), idea: p.brief.idea, mode: p.brief.mode, status: p.status, createdAt: p.createdAt, updatedAt: p.updatedAt,
          scenes: p.plan?.scenes?.length || 0, thumbnail: p.plan?.scenes?.map((s) => s.motion?.poster || s.image?.path || s.upload?.poster).find(Boolean) || null, production: p.production?.state || null, render: rendered ? { id: rendered.id, path: rendered.path, duration: rendered.duration } : null });
      } catch { /* skip corrupt */ }
    }
    return out.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  create(brief) {
    const id = rid('p');
    const now = Date.now();
    const project = { id, version: VERSION, status: 'draft', createdAt: now, updatedAt: now, brief, plan: null, timeline: null, renders: [], qc: null, history: [{ at: now, event: 'created' }] };
    mkdirSync(join(this.root(id), 'assets'), { recursive: true });
    this.cache.set(id, project);
    this.#write(id);
    return project;
  }

  get(id) {
    if (this.cache.has(id)) return this.cache.get(id);
    const file = join(this.root(id), 'project.json');
    if (!existsSync(file)) throw Object.assign(new Error('Project not found.'), { status: 404 });
    const p = upgrade(JSON.parse(readFileSync(file, 'utf8')));
    this.cache.set(id, p);
    return p;
  }

  /** Mutate a project; saved atomically and shortly afterwards (coalesced). */
  update(id, fn, event) {
    const p = this.get(id);
    fn(p);
    p.updatedAt = Date.now();
    if (event) { p.history.push({ at: p.updatedAt, event: event.event || event, detail: event.detail }); if (p.history.length > 300) p.history.splice(0, p.history.length - 300); }
    this.#schedule(id);
    return p;
  }

  #schedule(id) {
    if (this.timers.has(id)) return;
    this.timers.set(id, setTimeout(() => { this.timers.delete(id); this.#write(id); }, 120));
    this.timers.get(id).unref?.();
  }

  #write(id) {
    const file = join(this.root(id), 'project.json');
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.cache.get(id), null, 1));
    renameSync(tmp, file);
  }

  flush() {
    for (const [id, t] of this.timers) { clearTimeout(t); this.timers.delete(id); this.#write(id); }
  }

  remove(id) {
    this.cache.delete(id);
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    rmSync(this.root(id), { recursive: true, force: true });
  }

  size(id) {
    let total = 0;
    const walk = (d) => { for (const n of readdirSync(d)) { const f = join(d, n); const s = statSync(f); if (s.isDirectory()) walk(f); else total += s.size; } };
    try { walk(this.root(id)); } catch { /* ignore */ }
    return total;
  }

  // ----------------------------------------------------------------------------------- character library
  libraryList() {
    const out = [];
    for (const n of readdirSync(this.libDir)) {
      try { out.push(JSON.parse(readFileSync(join(this.libDir, n, 'profile.json'), 'utf8'))); } catch { /* skip */ }
    }
    return out.sort((a, b) => b.savedAt - a.savedAt);
  }
  libraryDir(id) {
    if (!/^lc_[a-f0-9]{8}$/.test(id)) throw Object.assign(new Error('Invalid library id.'), { status: 400 });
    return join(this.libDir, id);
  }
  /** Save a project character (with its reference image and identity embedding) to the reusable library. */
  librarySave(projectId, character) {
    if (!character.reference?.image) throw Object.assign(new Error('Generate or upload a reference image for this character first.'), { status: 400 });
    const id = rid('lc');
    const dir = this.libraryDir(id);
    mkdirSync(dir, { recursive: true });
    cpSync(this.assetPath(projectId, character.reference.image), join(dir, 'ref.png'));
    if (character.reference.embedding && existsSync(this.assetPath(projectId, character.reference.embedding))) cpSync(this.assetPath(projectId, character.reference.embedding), join(dir, 'ref.pt'));
    const profile = { id, name: character.name, role: character.role, kind: character.kind || 'person', gender: character.gender, age: character.age ?? null, appearance: character.appearance, wardrobe: character.wardrobe, voice: character.voice,
      savedAt: Date.now(), hasEmbedding: existsSync(join(dir, 'ref.pt')) };
    writeFileSync(join(dir, 'profile.json'), JSON.stringify(profile, null, 1));
    return profile;
  }
  /** Copy a library character into a project and return the character record for plan.characters. */
  libraryImport(projectId, libId) {
    const dir = this.libraryDir(libId);
    const profile = JSON.parse(readFileSync(join(dir, 'profile.json'), 'utf8'));
    const dest = join(this.root(projectId), 'assets', 'characters', libId);
    mkdirSync(dest, { recursive: true });
    cpSync(join(dir, 'ref.png'), join(dest, 'ref.png'));
    const hasEmb = existsSync(join(dir, 'ref.pt'));
    if (hasEmb) cpSync(join(dir, 'ref.pt'), join(dest, 'ref.pt'));
    return { profile, reference: { image: `assets/characters/${libId}/ref.png`, embedding: hasEmb ? `assets/characters/${libId}/ref.pt` : null, source: 'library' } };
  }
  libraryDelete(id) { rmSync(this.libraryDir(id), { recursive: true, force: true }); }
}

export const ensureDir = (p) => mkdirSync(dirname(p), { recursive: true });
