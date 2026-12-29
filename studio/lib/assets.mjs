/** The media library: clips, pictures and sounds that are not tied to one project. One folder per item. */
import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FILE_NAME = /^[a-z0-9][a-z0-9._-]{0,60}$/i;
const bad = (message, status = 400) => Object.assign(new Error(message), { status });

export class AssetStore {
  constructor(dataDir) {
    this.dir = join(dataDir, 'assets');
    mkdirSync(this.dir, { recursive: true });
    this.cache = new Map();
  }

  folder(id) {
    if (!/^a_[a-f0-9]{8}$/.test(id || '')) throw bad('Invalid library id.');
    return join(this.dir, id);
  }
  path(id, name) {
    if (!FILE_NAME.test(name || '')) throw bad('Invalid file name.');
    return join(this.folder(id), name);
  }

  create({ kind, name, source, status = 'ready', ...rest }) {
    if (!['video', 'image', 'audio'].includes(kind)) throw bad('Unknown kind of file.');
    const id = `a_${randomBytes(4).toString('hex')}`;
    mkdirSync(this.folder(id), { recursive: true });
    const now = Date.now();
    const asset = { id, kind, name: String(name || kind).slice(0, 120), source, status, createdAt: now, updatedAt: now, ...rest };
    this.#write(asset);
    return asset;
  }

  get(id) {
    if (this.cache.has(id)) return this.cache.get(id);
    const file = join(this.folder(id), 'asset.json');
    if (!existsSync(file)) throw bad('This item is no longer in the library.', 404);
    const a = JSON.parse(readFileSync(file, 'utf8'));
    this.cache.set(id, a);
    return a;
  }

  update(id, patch) {
    const a = { ...this.get(id), ...patch, id, updatedAt: Date.now() };
    this.#write(a);
    return a;
  }

  #write(a) {
    const file = join(this.folder(a.id), 'asset.json');
    writeFileSync(`${file}.tmp`, JSON.stringify(a, null, 1));
    renameSync(`${file}.tmp`, file);
    this.cache.set(a.id, a);
  }

  list(kind) {
    const out = [];
    for (const id of readdirSync(this.dir)) {
      try { const a = this.get(id); if (!kind || a.kind === kind) out.push(a); } catch { /* skip damaged entries */ }
    }
    return out.sort((x, y) => y.createdAt - x.createdAt);
  }

  sizeMB(id) {
    let n = 0;
    for (const f of readdirSync(this.folder(id))) n += statSync(join(this.folder(id), f)).size;
    return Math.round(n / 104857.6) / 10;
  }

  /** Copy one of the item's files into a project, so deleting the library item never breaks a video. */
  copyTo(id, name, dest) { cpSync(this.path(id, name), dest); }

  remove(id) {
    rmSync(this.folder(id), { recursive: true, force: true });
    this.cache.delete(id);
  }
}
