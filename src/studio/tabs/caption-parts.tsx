/** Editors for one caption line and one piece of text on the picture; used by the timeline and the captions tab. */
import { useStudio } from '../core';
import { Button, Field, Seg, Switch, title } from '../ui';
import type { CaptionClip, Project, TextClip, Timeline, TlSettings } from '../types';
import { joinWords } from '../../../studio/lib/words.mjs';

export const captionText = (c: CaptionClip) => c.text ?? joinWords(c.words.map((w) => w.w));

export function CaptionEditor({ clip, onChange, label }: { clip: CaptionClip; onChange: (p: Partial<CaptionClip>) => void; label: string }) {
  return (
    <div className="stack cap-edit">
      <div className="row between wrap tight"><strong>{label}</strong><Switch checked={clip.enabled} onChange={(v) => onChange({ enabled: v })} label="Show" /></div>
      <textarea rows={2} value={captionText(clip)} disabled={!clip.enabled} aria-label={`Captions: ${label}`} onChange={(e) => onChange({ text: e.target.value })} />
      <Field label={clip.shift ? `Shown ${Math.abs(clip.shift).toFixed(1)} s ${clip.shift > 0 ? 'later' : 'earlier'}` : 'Timing: with the voice'}><input type="range" min={-1.5} max={1.5} step={0.1} value={clip.shift ?? 0} disabled={!clip.enabled} onChange={(e) => onChange({ shift: Number(e.target.value) })} /></Field>
    </div>
  );
}

const PLACES = [{ y: 0.14, label: 'Top' }, { y: 0.32, label: 'Upper' }, { y: 0.5, label: 'Middle' }, { y: 0.8, label: 'Lower' }];

export function TextEditor({ clip, project, tl, onChange, onRemove }: { clip: TextClip; project: Project; tl: Timeline; onChange: (p: Partial<TextClip>) => void; onRemove: () => void }) {
  const { options } = useStudio();
  const scenes = project.plan?.scenes || [];
  const length = clip.sceneId ? tl.tracks.video.find((v) => v.sceneId === clip.sceneId)?.duration ?? 5 : tl.duration;
  return (
    <div className="stack cap-edit">
      <Field label="Text"><textarea rows={2} maxLength={200} value={clip.text} onChange={(e) => onChange({ text: e.target.value })} /></Field>
      <div className="form-grid tight">
        <Field label="Appears in"><select value={clip.sceneId || ''} onChange={(e) => onChange({ sceneId: e.target.value || null, offset: 0 })}><option value="">The whole video</option>{scenes.map((s) => <option key={s.id} value={s.id}>Scene {s.index}</option>)}</select></Field>
        <Field label={`Starts at ${clip.offset.toFixed(1)} s`}><input type="range" min={0} max={Math.max(0.5, length - 0.3)} step={0.1} value={Math.min(clip.offset, length)} onChange={(e) => onChange({ offset: Number(e.target.value) })} /></Field>
        <Field label={`Stays for ${clip.duration.toFixed(1)} s`}><input type="range" min={0.5} max={Math.max(1, length)} step={0.1} value={Math.min(clip.duration, Math.max(1, length))} onChange={(e) => onChange({ duration: Number(e.target.value) })} /></Field>
        <Field label="Size"><select value={clip.size} onChange={(e) => onChange({ size: e.target.value })}>{options?.textSizes.map((x) => <option key={x} value={x}>{title(x)}</option>)}</select></Field>
        <Field label="Style"><select value={clip.look} onChange={(e) => onChange({ look: e.target.value })}>{Object.entries(options?.textLooks || {}).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="Colour"><input type="color" value={clip.color} onChange={(e) => onChange({ color: e.target.value.toUpperCase() })} /></Field>
      </div>
      <div className="row between wrap tight">
        <Seg label="Position" value={PLACES.find((p) => Math.abs(p.y - clip.y) < 0.02)?.label || ''} onChange={(l) => onChange({ y: PLACES.find((p) => p.label === l)!.y })} options={PLACES.map((p) => ({ id: p.label, label: p.label }))} />
        <Button small variant="ghost" icon="trash" onClick={onRemove}>Remove text</Button>
      </div>
    </div>
  );
}

let n = 0;
/** Local id until it is saved; the engine gives it a permanent one. */
export const newText = (offset = 0, sceneId: string | null = null): TextClip => ({ id: `new-${++n}`, text: 'Your text', sceneId, offset, start: offset, duration: 2.5, y: 0.14, size: 'medium', look: 'outline', color: '#FFFFFF' });

export function CaptionStyle({ s, set }: { s: TlSettings; set: (p: Partial<TlSettings>) => void }) {
  const { options } = useStudio();
  return (
    <div className="form-grid tight">
      <Field label="Captions"><Switch checked={s.captions} onChange={(v) => set({ captions: v })} label="Show captions" /></Field>
      <Field label="Style" hint={options?.captionStyles[s.captionStyle]}><select value={s.captionStyle} disabled={!s.captions} onChange={(e) => set({ captionStyle: e.target.value })}>{Object.keys(options?.captionStyles || {}).map((k) => <option key={k} value={k}>{title(k)}</option>)}</select></Field>
      <Field label="Position"><select value={s.captionPosition || 'low'} disabled={!s.captions} onChange={(e) => set({ captionPosition: e.target.value as TlSettings['captionPosition'] })}><option value="low">Low, above the TikTok buttons</option><option value="middle">Middle</option><option value="top">Top</option></select></Field>
      <Field label="Highlight colour"><input type="color" value={s.captionAccent} disabled={!s.captions} onChange={(e) => set({ captionAccent: e.target.value.toUpperCase() })} /></Field>
    </div>
  );
}
