import { useState } from 'react';
import { MAX_SCENE_WORDS, STYLES, STYLE_LABELS, TARGET_SCENE_SECONDS } from '../constants';
import { findAvoidedClaims, generateScript, remapGeneratedScenes, validateProductForScript, validateScript } from '../script';
import type { PresenterRecord, Project, Scene, ScriptStyle, StepId } from '../types';
import { isSensitiveCategory } from '../types';
import { countWords } from '../utils';
import type { ToastKind } from './Toast';
import {
  IconAlert,
  IconArrowRight,
  IconBag,
  IconCamera,
  IconCheck,
  IconFilm,
  IconInfo,
  IconRefresh,
  IconScript,
  IconSparkle,
} from './Icons';

interface ScriptStepProps {
  project: Project;
  presenter: PresenterRecord | null;
  updateProject: (updater: (project: Project) => Project) => void;
  notify: (message: string, kind?: ToastKind) => void;
  goTo: (step: StepId) => void;
}

const STYLE_ICONS = {
  'show-and-tell': IconCamera,
  'three-reasons': IconScript,
  unboxing: IconFilm,
  offer: IconBag,
} as const;

export function ScriptStep({ project, presenter, updateProject, notify, goTo }: ScriptStepProps) {
  const [genError, setGenError] = useState<string | null>(null);
  const product = project.product;
  const fieldIssues = validateProductForScript(product);
  const scriptIssues = project.scenes.length > 0 ? validateScript(project) : [];
  const avoidMatches = findAvoidedClaims(product, project.scenes);
  const sensitive = isSensitiveCategory(product.category);
  const hasScenes = project.scenes.length > 0;

  function applyStyle(style: ScriptStyle) {
    const result = generateScript(product, style);
    if (!result.ok) {
      setGenError(result.error);
      notify(result.error, 'error');
      if (project.scenes.length === 0) {
        updateProject((current) => ({ ...current, style }));
      }
      return;
    }
    const scenes = remapGeneratedScenes(result.scenes, project.scenes);
    setGenError(null);
    updateProject((current) => ({
      ...current,
      style,
      scenes,
      scriptGeneratedAt: new Date().toISOString(),
    }));
    notify(`Script built in ${STYLE_LABELS[style]} style from your facts.`, 'success');
  }

  function chooseStyle(style: ScriptStyle) {
    if (style === project.style && hasScenes) return;
    applyStyle(style);
  }

  function updateScene(sceneId: string, changes: Partial<Scene>) {
    updateProject((current) => ({
      ...current,
      scenes: current.scenes.map((scene) => (scene.id === sceneId ? { ...scene, ...changes } : scene)),
    }));
  }

  const totalWords = project.scenes.reduce((sum, scene) => sum + countWords(scene.text), 0);

  return (
    <div className="stack-lg">
      {sensitive ? (
        <div className="callout warning" role="note">
          <IconAlert size={20} />
          <div>
            <strong>{product.category} rules apply.</strong> AI scenes may not show product use or effects. Mark any scene that shows use or an
            effect below. Its Flow prompt will be blocked and you will use your real footage for it instead.
          </div>
        </div>
      ) : null}

      {/* Style picker */}
      <section aria-labelledby="style-title">
        <div className="section-title-row">
          <div>
            <h2 id="style-title" className="section-heading">Choose a script style</h2>
            <p className="muted small">Smart templates use only the facts you entered. Pick a style to build a fresh four-scene script.</p>
          </div>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => applyStyle(project.style)}
            disabled={fieldIssues.length > 0}
            title={fieldIssues.length > 0 ? 'Complete the product fields first' : 'Rebuild the current style from your facts'}
          >
            <IconRefresh size={17} /> Rebuild script
          </button>
        </div>

        <div className="style-grid" role="group" aria-label="Script styles">
          {STYLES.map((style) => {
            const Icon = STYLE_ICONS[style.id];
            const selected = project.style === style.id;
            return (
              <button
                key={style.id}
                type="button"
                className={`style-card ${selected ? 'is-selected' : ''}`}
                aria-pressed={selected}
                onClick={() => chooseStyle(style.id)}
              >
                <span className="style-icon">
                  <Icon size={21} />
                </span>
                <span className="style-copy">
                  <span className="style-name-row">
                    <strong>{style.name}</strong>
                    <span className="style-tagline">{style.tagline}</span>
                  </span>
                  <span className="style-desc">{style.description}</span>
                </span>
                <span className="style-check" aria-hidden="true">
                  {selected ? <IconCheck size={15} /> : null}
                </span>
              </button>
            );
          })}
        </div>
        <p className="hint style-hint">Choosing a different style rebuilds the script and replaces manual edits. Use “Rebuild script” to refresh the current style from updated facts.</p>

        {genError ? (
          <div className="callout danger inline-callout" role="alert">
            <IconAlert size={18} />
            <div>{genError}</div>
          </div>
        ) : null}
      </section>

      {/* Missing product fields */}
      {fieldIssues.length > 0 ? (
        <div className="callout warning" role="alert">
          <IconInfo size={20} />
          <div>
            <strong>The script needs a few product facts first</strong>
            <ul className="issue-list-compact">
              {fieldIssues.map((issue, index) => (
                <li key={`${issue.field}-${index}`}>{issue.message}</li>
              ))}
            </ul>
            <button type="button" className="btn btn-secondary btn-sm callout-action" onClick={() => goTo('product')}>
              Go to Product <IconArrowRight size={15} />
            </button>
          </div>
        </div>
      ) : null}

      {/* Scenes */}
      {hasScenes ? (
        <section aria-labelledby="scenes-title">
          <div className="section-title-row">
            <div>
              <h2 id="scenes-title" className="section-heading">Your script</h2>
              <p className="muted small">
                {project.scenes.length} scenes · {project.scenes.length * TARGET_SCENE_SECONDS} seconds target · {totalWords} spoken words · edit any line
              </p>
            </div>
            <span className="chip chip-accent">{STYLE_LABELS[project.style]}</span>
          </div>

          {scriptIssues.length > 0 ? (
            <div className="callout danger inline-callout" role="alert">
              <IconAlert size={18} />
              <div>
                <strong>Fix these before copying prompts or exporting</strong>
                <ul className="issue-list-compact">
                  {scriptIssues.map((issue, index) => (
                    <li key={index}>{issue.message}</li>
                  ))}
                </ul>
              </div>
            </div>
          ) : (
            <div className="callout success inline-callout">
              <IconCheck size={18} />
              <div>
                Every scene is {MAX_SCENE_WORDS} spoken words or fewer. Price and “tap the orange basket” are included.
                {avoidMatches.length === 0 && product.avoidClaims.trim() ? ' None of your claims to avoid appear in the script.' : ''}
              </div>
            </div>
          )}

          <div className="scene-list">
            {project.scenes.map((scene, index) => {
              const words = countWords(scene.text);
              const over = words > MAX_SCENE_WORDS;
              const isBlockedScene = sensitive && scene.visualMode === 'use-real';
              return (
                <article className={`scene-card panel ${over ? 'is-over' : ''}`} key={scene.id}>
                  <header className="scene-head">
                    <div className="scene-title">
                      <span className="scene-num">{index + 1}</span>
                      <div>
                        <strong>{scene.beat}</strong>
                        <span className="scene-sub">
                          Scene {index + 1} · {TARGET_SCENE_SECONDS}-second clip
                        </span>
                      </div>
                    </div>
                    <span className={`chip ${over ? 'chip-danger' : ''}`} aria-label={`${words} spoken words out of ${MAX_SCENE_WORDS}`}>
                      {words} / {MAX_SCENE_WORDS} words
                    </span>
                  </header>

                  <textarea
                    className="textarea scene-input"
                    aria-label={`Spoken line for scene ${index + 1}`}
                    value={scene.text}
                    rows={3}
                    placeholder="Write Hartley's spoken line for this scene."
                    onChange={(event) => updateScene(scene.id, { text: event.target.value })}
                  />

                  <div className="scene-foot">
                    <span className="muted small">Spoken dialogue · casual British English · only facts you entered</span>
                    <span className={`counter ${over ? 'over' : ''}`}>
                      {over ? `Remove ${words - MAX_SCENE_WORDS} word${words - MAX_SCENE_WORDS === 1 ? '' : 's'}` : 'Within the 18-word limit'}
                    </span>
                  </div>

                  {over ? (
                    <p className="field-error" role="alert">
                      <IconAlert size={14} /> This scene is {words - MAX_SCENE_WORDS} word{words - MAX_SCENE_WORDS === 1 ? '' : 's'} over the limit. Prompts and export stay blocked until it is 18 words or fewer.
                    </p>
                  ) : null}
                  {words === 0 ? (
                    <p className="field-error" role="alert">
                      <IconAlert size={14} /> Add a spoken line for this scene, or rebuild the script.
                    </p>
                  ) : null}

                  {sensitive ? (
                    <div className="use-toggle">
                      <div className="use-toggle-label">
                        <strong>Does this scene show product use or effects?</strong>
                        <span className="muted small">Required for {product.category}. Use footage you filmed yourself if yes.</span>
                      </div>
                      <div className="seg seg-full" role="group" aria-label={`Scene ${index + 1} product use or effects`}>
                        <button
                          type="button"
                          className={scene.visualMode === 'presenter' ? 'is-active' : ''}
                          aria-pressed={scene.visualMode === 'presenter'}
                          onClick={() => updateScene(scene.id, { visualMode: 'presenter' })}
                        >
                          No · AI presenter allowed
                        </button>
                        <button
                          type="button"
                          className={scene.visualMode === 'use-real' ? 'is-active is-blocked' : ''}
                          aria-pressed={scene.visualMode === 'use-real'}
                          onClick={() => updateScene(scene.id, { visualMode: 'use-real' })}
                        >
                          Yes · real footage only
                        </button>
                      </div>
                      {isBlockedScene ? (
                        <div className="callout danger inline-callout scene-block-callout">
                          <IconAlert size={17} />
                          <div>
                            <strong>AI prompt blocked for Scene {index + 1}.</strong> Film this scene with your real product footage instead. Then
                            upload it in Edit & export and mark it as real footage.
                          </div>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>

          <div className="script-next-row">
            <button type="button" className="btn btn-primary btn-lg" onClick={() => goTo('prompts')}>
              Continue to Flow prompts <IconArrowRight size={18} />
            </button>
            {!presenter ? <span className="muted small">Tip: add Hartley's reference image before copying prompts.</span> : null}
          </div>
        </section>
      ) : (
        <div className="empty-state panel">
          <span className="empty-icon">
            <IconSparkle size={26} />
          </span>
          <h3>No script yet</h3>
          <p className="muted">
            {fieldIssues.length === 0
              ? 'Pick a style above to build four ready-to-edit scenes from your facts.'
              : 'Fill in the product details, then pick a style above to build your script.'}
          </p>
          {fieldIssues.length === 0 ? (
            <button type="button" className="btn btn-primary" onClick={() => applyStyle(project.style)}>
              <IconSparkle size={18} /> Build my script ({STYLE_LABELS[project.style]})
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
}
