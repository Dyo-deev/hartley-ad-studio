import { PRESENTER_DESCRIPTION, STYLES } from '../constants';
import { publicUrl } from '../utils';
import {
  IconAlert,
  IconArrowRight,
  IconBag,
  IconCheck,
  IconFilm,
  IconLock,
  IconMusic,
  IconPlus,
  IconScissors,
  IconScript,
  IconShield,
  IconSparkle,
  IconUser,
  IconWand,
  LogoMark,
} from './Icons';

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`brand ${compact ? 'brand-compact' : ''}`}>
      <LogoMark size={compact ? 34 : 42} />
      <div className="brand-text">
        <span className="brand-name">Hartley</span>
        <span className="brand-sub">Ad Studio</span>
      </div>
    </div>
  );
}

const HOW_STEPS = [
  { icon: IconBag, title: 'Add your product', text: 'Real photos and plain facts.' },
  { icon: IconUser, title: 'Save Hartley once', text: 'Her look is locked in every prompt.' },
  { icon: IconScript, title: 'Build the script', text: 'Four scenes, 18 words at most.' },
  { icon: IconWand, title: 'Generate in Flow', text: 'Copy each Veo 3.1 prompt.' },
  { icon: IconScissors, title: 'Edit the clips', text: 'Trim, reorder, caption, add music.' },
  { icon: IconShield, title: 'Check and export', text: '1080 × 1920 MP4 with AI label.' },
];

export function Onboarding({
  loadingSample,
  sampleError,
  onStartSample,
  onStartBlank,
}: {
  loadingSample: boolean;
  sampleError: string | null;
  onStartSample: () => void;
  onStartBlank: () => void;
}) {
  return (
    <div className="onboarding">
      <header className="onboarding-nav">
        <Brand />
        <span className="chip chip-quiet">
          <IconLock size={13} /> Private by design
        </span>
      </header>

      <main className="onboarding-hero">
        <div className="hero-copy">
          <span className="eyebrow-pill">
            <IconSparkle size={14} /> TikTok Shop ad maker
          </span>
          <h1>
            From product photo to <em>ready-to-post</em> in six simple steps.
          </h1>
          <p className="hero-lead">
            Upload your product. Hartley presents it. Paste her prompts into Google Flow, then come back to trim, caption and export a
            1080 × 1920 ad.
          </p>

          {sampleError ? (
            <div className="callout danger" role="alert">
              <IconAlert size={19} />
              <div>{sampleError}</div>
            </div>
          ) : null}

          <div className="hero-actions">
            <button type="button" className="btn btn-primary btn-lg" onClick={onStartSample} disabled={loadingSample}>
              {loadingSample ? <span className="spinner" aria-hidden="true" /> : <IconSparkle size={19} />}
              {loadingSample ? 'Building your sample…' : 'Try the sample ad'}
            </button>
            <button type="button" className="btn btn-secondary btn-lg" onClick={onStartBlank} disabled={loadingSample}>
              <IconPlus size={19} /> Start from blank
            </button>
          </div>

          <ul className="hero-points">
            <li>
              <IconCheck size={16} /> No API keys, logins or credits
            </li>
            <li>
              <IconCheck size={16} /> Files stay in this browser
            </li>
            <li>
              <IconCheck size={16} /> Works on iPhone Safari and desktop
            </li>
          </ul>
        </div>

        <div className="hero-visual" aria-hidden="true">
          <div className="hero-glow" />
          <div className="hero-phone">
            <img className="hero-bg" src={publicUrl('sample/scene-1.jpg')} alt="" />
            <div className="hero-shade" />
            <span className="hero-ai">
              <span className="hero-ai-dot" /> AI-generated
            </span>
            <div className="hero-caption">Right, have a look at the Terra Ribbed Stoneware Mug.</div>
            <div className="hero-card">
              <div className="hero-card-photo">
                <img src={publicUrl('sample/mug-1.jpg')} alt="" />
              </div>
              <div className="hero-card-copy">
                <strong>£18</strong>
                <span>Terra Ribbed Stoneware Mug</span>
                <small>2 for £30</small>
              </div>
              <div className="hero-cta">Tap the orange basket</div>
            </div>
          </div>
          <span className="float-chip chip-a">9:16 · 1080 × 1920</span>
          <span className="float-chip chip-b">
            <IconLock size={13} /> AI label always on
          </span>
          <span className="float-chip chip-c">
            <IconMusic size={13} /> Optional music
          </span>
        </div>
      </main>

      <section className="how-strip" aria-label="How Hartley Ad Studio works">
        {HOW_STEPS.map((item, index) => {
          const Icon = item.icon;
          return (
            <div className="how-step" key={item.title}>
              <span className="how-num">{index + 1}</span>
              <Icon size={20} />
              <strong>{item.title}</strong>
              <span>{item.text}</span>
            </div>
          );
        })}
      </section>

      <footer className="onboarding-foot">
        <span>
          <IconFilm size={15} /> Product card uses your real photo
        </span>
        <span>
          <IconArrowRight size={15} /> {STYLES.length} script styles
        </span>
        <span>
          <IconLock size={15} /> {PRESENTER_DESCRIPTION.length > 0 ? 'Hartley locked in every prompt' : ''}
        </span>
      </footer>
    </div>
  );
}
