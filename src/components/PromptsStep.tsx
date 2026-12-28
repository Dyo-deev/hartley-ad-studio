import { useState } from 'react';
import { useAssetUrl } from '../assetUrls';
import { FLOW_URL, STYLE_LABELS, TARGET_SCENE_SECONDS } from '../constants';
import { ATTACH_REMINDER, buildAllPromptsText, buildPromptItems } from '../prompts';
import { validateProduct, validateScript } from '../script';
import type { PresenterRecord, Project, StepId } from '../types';
import { isSensitiveCategory } from '../types';
import type { ToastKind } from './Toast';
import {
  IconAlert,
  IconArrowRight,
  IconCheck,
  IconChevronDown,
  IconCopy,
  IconExternal,
  IconImage,
  IconInfo,
  IconLock,
  IconSparkle,
  IconWand,
} from './Icons';

interface PromptsStepProps {
  project: Project;
  presenter: PresenterRecord | null;
  presenterUrl: string | undefined;
  notify: (message: string, kind?: ToastKind) => void;
  goTo: (step: StepId) => void;
}

function fallbackCopy(text: string): boolean {
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '-1000px';
    area.style.left = '-1000px';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.focus();
    area.select();
    area.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to execCommand below (older iOS Safari, embedded frames).
  }
  return fallbackCopy(text);
}

const STEP_LABELS: Record<StepId, string> = {
  product: 'Product',
  presenter: 'Presenter',
  script: 'Script',
  prompts: 'Flow prompts',
  edit: 'Edit & export',
  check: 'Final check',
};

export function PromptsStep({ project, presenter, presenterUrl, notify, goTo }: PromptsStepProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});
  const product = project.product;
  const mainPhoto = product.photos[0];
  const photoUrl = useAssetUrl(project.id, mainPhoto?.id);

  const productIssues = validateProduct(product);
  const scriptIssues = project.scenes.length > 0 ? validateScript(project) : [];
  const blockers: Array<{ title: string; messages: string[]; step: StepId }> = [];

  if (productIssues.length > 0) {
    blockers.push({
      title: 'Product details',
      messages: Array.from(new Set(productIssues.map((issue) => issue.message))),
      step: 'product',
    });
  }
  if (!presenter) {
    blockers.push({
      title: 'Presenter reference',
      messages: ["Add Hartley's reference image and save it on this device."],
      step: 'presenter',
    });
  }
  if (project.scenes.length === 0) {
    blockers.push({ title: 'Script', messages: ['Build a four-scene script in the Script step.'], step: 'script' });
  } else if (scriptIssues.length > 0) {
    blockers.push({ title: 'Script', messages: scriptIssues.map((issue) => issue.message), step: 'script' });
  }

  async function handleCopy(text: string, successMessage: string, id: string) {
    const ok = await copyToClipboard(text);
    if (!ok) {
      notify('Copy did not work automatically. Select the prompt text and copy it manually.', 'error');
      return;
    }
    setCopiedId(id);
    window.setTimeout(() => {
      setCopiedId((current) => (current === id ? null : current));
    }, 2000);
    notify(successMessage, 'success');
  }

  if (blockers.length > 0) {
    return (
      <div className="panel blockers-panel">
        <span className="blockers-icon">
          <IconLock size={26} />
        </span>
        <h2>Finish these steps before copying prompts</h2>
        <p className="muted">
          Prompts lock the presenter description, your real product and your exact facts. Complete these items so nothing gets invented.
        </p>
        <div className="blocker-list">
          {blockers.map((blocker) => (
            <div className="blocker" key={`${blocker.step}-${blocker.title}`}>
              <div>
                <strong>{blocker.title}</strong>
                <ul className="issue-list-compact">
                  {blocker.messages.map((message, index) => (
                    <li key={index}>{message}</li>
                  ))}
                </ul>
              </div>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => goTo(blocker.step)}>
                Fix in {STEP_LABELS[blocker.step]} <IconArrowRight size={15} />
              </button>
            </div>
          ))}
        </div>
      </div>
    );
  }

  const items = buildPromptItems(project);
  const available = items.filter((item) => !item.blocked && item.prompt);
  const blockedCount = items.length - available.length;
  const sensitive = isSensitiveCategory(product.category);
  const copyAllId = 'all-prompts';
  const copiedAll = copiedId === copyAllId;

  return (
    <div className="stack-lg">
      {/* Reference brief */}
      <section className="panel flow-brief">
        <div className="flow-brief-head">
          <div>
            <span className="eyebrow">Before you generate</span>
            <h2 className="section-heading">Attach both references in Google Flow</h2>
            <p className="muted small">
              Attach Hartley's saved reference image and your main product photo before every generation. Use Veo 3.1, vertical 9:16, 8
              seconds per clip.
            </p>
          </div>
          <a className="btn btn-secondary" href={FLOW_URL} target="_blank" rel="noopener noreferrer">
            Open Google Flow <IconExternal size={16} />
          </a>
        </div>

        <div className="flow-ref-cards">
          <div className="flow-ref-card">
            <div className="flow-thumb">
              {presenterUrl ? <img src={presenterUrl} alt="" /> : <IconImage size={20} />}
            </div>
            <div className="flow-ref-copy">
              <span className="ref-num">Reference 1 · required</span>
              <strong>Hartley's saved portrait</strong>
              <span className="muted small">Same image in every scene · locked description</span>
            </div>
            <span className="chip chip-accent">
              <IconLock size={12} /> Attach
            </span>
          </div>
          <div className="flow-ref-card">
            <div className="flow-thumb flow-thumb-product">
              {photoUrl ? <img src={photoUrl} alt="" /> : <IconImage size={20} />}
            </div>
            <div className="flow-ref-copy">
              <span className="ref-num">Reference 2 · required</span>
              <strong>{mainPhoto?.name || 'Main product photo'}</strong>
              <span className="muted small">Real colour, size and packaging</span>
            </div>
            <span className="chip chip-accent">
              <IconLock size={12} /> Attach
            </span>
          </div>
        </div>

        <div className="flow-steps-strip">
          <span><strong>1</strong> Open Flow and choose Veo 3.1</span>
          <span><strong>2</strong> Attach both references</span>
          <span><strong>3</strong> Set 9:16 and 8 seconds</span>
          <span><strong>4</strong> Paste the prompt and generate</span>
        </div>
      </section>

      {sensitive && blockedCount > 0 ? (
        <div className="callout warning" role="note">
          <IconAlert size={20} />
          <div>
            <strong>{blockedCount} scene{blockedCount === 1 ? ' has' : 's have'} no AI prompt.</strong> {product.category} scenes that show
            product use or effects must use your real footage. Film those scenes yourself and upload the footage in Edit & export.
            <button type="button" className="btn btn-secondary btn-sm callout-action" onClick={() => goTo('script')}>
              Review in Script <IconArrowRight size={15} />
            </button>
          </div>
        </div>
      ) : null}

      {/* Prompt list */}
      <section aria-labelledby="prompts-title">
        <div className="section-title-row">
          <div>
            <h2 id="prompts-title" className="section-heading">Scene prompts</h2>
            <p className="muted small">
              {available.length} ready prompt{available.length === 1 ? '' : 's'} · {items.length} scene{items.length === 1 ? '' : 's'} · {TARGET_SCENE_SECONDS} seconds each
            </p>
          </div>
          <button
            type="button"
            className={`btn ${copiedAll ? 'btn-success-soft' : 'btn-secondary'}`}
            onClick={() =>
              handleCopy(
                buildAllPromptsText(project),
                `Copied prompts for ${available.length} AI scene${available.length === 1 ? '' : 's'}.`,
                copyAllId,
              )
            }
            disabled={available.length === 0}
          >
            {copiedAll ? <IconCheck size={17} /> : <IconCopy size={17} />}
            {copiedAll ? 'All copied!' : `Copy all prompts (${available.length})`}
          </button>
        </div>

        <div className="prompt-list">
          {items.map((item) => {
            const key = `prompt-${item.index}`;
            const isCopied = copiedId === key;
            const isOpen = Boolean(expanded[item.index]);
            const sceneTitle = (
              <div className="scene-title">
                <span className={`scene-num ${item.blocked ? 'blocked' : ''}`}>{item.index + 1}</span>
                <div>
                  <strong>{item.scene.beat}</strong>
                  <span className="scene-sub">
                    Scene {item.index + 1} · {STYLE_LABELS[project.style]} · {TARGET_SCENE_SECONDS} seconds
                  </span>
                </div>
              </div>
            );

            if (item.blocked) {
              return (
                <article className="panel prompt-card prompt-blocked" key={item.scene.id}>
                  <header className="prompt-head">
                    {sceneTitle}
                    <span className="chip chip-danger">
                      <IconLock size={12} /> AI prompt blocked
                    </span>
                  </header>
                  <div className="callout danger inline-callout">
                    <IconAlert size={19} />
                    <div>
                      <strong>Real footage required for Scene {item.index + 1}.</strong>
                      <p>
                        This scene is marked as showing product use or effects. Because the category is {product.category}, an AI scene is
                        blocked here. Film this scene with your real product footage instead, then upload it as real footage in Edit & export.
                      </p>
                    </div>
                  </div>
                  <div className="prompt-block-actions">
                    <button type="button" className="btn btn-secondary" onClick={() => goTo('script')}>
                      Change scene setting
                    </button>
                    <button type="button" className="btn btn-primary" onClick={() => goTo('edit')}>
                      Upload real footage instead <IconArrowRight size={17} />
                    </button>
                  </div>
                </article>
              );
            }

            return (
              <article className="panel prompt-card" key={item.scene.id}>
                <header className="prompt-head">
                  {sceneTitle}
                  <div className="prompt-tags">
                    <span className="chip">
                      <IconWand size={12} /> Veo 3.1
                    </span>
                    <span className="chip">Vertical 9:16</span>
                    <span className="chip">8 sec</span>
                  </div>
                </header>

                <div className="prompt-ref-row">
                  <span className="prompt-ref-reminder">
                    <IconImage size={14} /> {ATTACH_REMINDER}
                  </span>
                  <span className="prompt-dialogue" title={item.scene.text}>
                    “{item.scene.text}”
                  </span>
                </div>

                <div className={`prompt-text-wrap ${isOpen ? 'is-expanded' : ''}`}>
                  <pre className="prompt-text" id={key}>
                    {item.prompt}
                  </pre>
                  {!isOpen ? <div className="prompt-fade" aria-hidden="true" /> : null}
                </div>

                <div className="prompt-actions">
                  <button
                    type="button"
                    className={`btn btn-lg ${isCopied ? 'btn-success-soft' : 'btn-primary'}`}
                    onClick={() => handleCopy(item.prompt || '', 'Prompt copied. Paste it into Google Flow.', key)}
                  >
                    {isCopied ? <IconCheck size={19} /> : <IconCopy size={18} />}
                    {isCopied ? 'Copied!' : 'Copy prompt'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => setExpanded((current) => ({ ...current, [item.index]: !current[item.index] }))}
                    aria-expanded={isOpen}
                  >
                    <IconChevronDown size={17} className={isOpen ? 'chev-up' : ''} />
                    {isOpen ? 'Show less' : 'Show full prompt'}
                  </button>
                  <span className="prompt-ai-note muted small">
                    <IconSparkle size={13} /> Burned in later: captions, product card, AI label
                  </span>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <div className="callout info">
        <IconInfo size={19} />
        <div>
          Generate each scene as its own 8-second 9:16 clip. Keep the same references each time. When all clips are downloaded, come back to
          Edit & export to trim, reorder, caption and add music.
        </div>
      </div>
    </div>
  );
}
