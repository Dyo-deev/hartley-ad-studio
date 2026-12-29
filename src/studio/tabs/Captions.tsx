/** Subtitles and text on the picture, with a preview next to them. */
import { Button, Card, Chip, Empty, Icon } from '../ui';
import { PRODUCING_REASON, isProducing, withoutPicture, listed, type TabProps } from './common';
import { CaptionEditor, CaptionStyle, TextEditor, newText } from './caption-parts';
import { PreviewPlayer, usePreview } from './Preview';
import { useTimelineDraft } from './use-timeline';
import { NoTimeline } from './Timeline';

function Editor({ project, reload }: TabProps) {
  const { draft, dirty, edit, save, revert, busy } = useTimelineDraft(project, reload);
  const { videoRef, stillRef, api: pv } = usePreview(project.id, draft);
  const lock = isProducing(project) ? PRODUCING_REASON : null;
  const no = (id: string) => project.plan?.scenes.find((s) => s.id === id)?.index ?? '';
  const caps = draft.tracks.captions; const texts = draft.tracks.text;
  return (
    <div className="cap-cols">
      <div className="tl-preview sticky"><PreviewPlayer videoRef={videoRef} stillRef={stillRef} api={pv} tl={draft} language={project.brief.language} /><p className="muted small">Letters and timing are very close to the export. Transitions and colours are only in the export.</p></div>
      <div className="stack gap">
        <div className="row wrap tight"><Button small variant="primary" icon="save" disabled={!dirty} busy={busy === 'save'} reason={lock} onClick={() => void save()}>Save</Button><Button small disabled={!dirty} onClick={revert}>Undo all</Button>{dirty && <Chip tone="warn">Not saved yet</Chip>}
          {caps.length > 0 && <a className="btn sm" href={`/api/projects/${project.id}/subtitles`} download><Icon name="download" size={15} /><span>Subtitle file (.srt)</span></a>}</div>
        <Card title="Caption style"><CaptionStyle s={draft.settings} set={(p) => edit((t) => { Object.assign(t.settings, p); })} /></Card>
        <Card title="Captions">
          {!caps.length ? <p className="muted">There is nothing to show yet: captions come from the recorded voice.</p> : <div className="stack gap">{caps.map((c) => <CaptionEditor key={c.id} clip={c} label={`Scene ${no(c.sceneId)}`} onChange={(p) => { edit((t) => { Object.assign(t.tracks.captions.find((x) => x.id === c.id)!, p); }); }} />)}</div>}
          {caps.length > 0 && <p className="muted small">Words you leave as they are keep their exact timing. New words share the time in between.</p>}
        </Card>
        <Card title="Text on the picture" actions={<Button small icon="plus" onClick={() => edit((t) => { t.tracks.text.push(newText(Math.round(pv.time * 10) / 10)); })}>Add text</Button>}>
          {!texts.length ? <p className="muted">A title, a price, a place or a call to action. Text starts at the position of the preview.</p> : <div className="stack gap">{texts.map((x) => <TextEditor key={x.id} clip={x} project={project} tl={draft} onChange={(p) => edit((t) => { Object.assign(t.tracks.text.find((y) => y.id === x.id)!, p); })} onRemove={() => edit((t) => { t.tracks.text = t.tracks.text.filter((y) => y.id !== x.id); })} />)}</div>}
        </Card>
      </div>
    </div>
  );
}

export default function Captions(props: TabProps) {
  const missing = withoutPicture(props.project);
  if (!props.project.timeline) return missing.length ? <Empty title="Captions come after the clips">{listed(missing)} no clip yet. Captions are timed to the finished timeline.</Empty> : <NoTimeline {...props} />;
  return <Editor key={props.project.id} {...props} />;
}
