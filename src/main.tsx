import { createRoot } from 'react-dom/client';

// Two apps share one page. `#/ad-studio` is the original Hartley Ad Studio (unchanged); everything else is the
// Cloud Ultra Studio. Each app's global CSS is loaded only for its own mode, and switching between them reloads
// the page so the two style sheets never mix.
const isLegacy = () => window.location.hash.startsWith('#/ad-studio');
const legacy = isLegacy();
const root = createRoot(document.getElementById('root') as HTMLElement);

window.addEventListener('hashchange', () => {
  if (isLegacy() !== legacy) window.location.reload();
});

if (legacy) {
  document.title = 'Hartley Ad Studio';
  await import('@fontsource-variable/manrope');
  await import('@fontsource-variable/fraunces');
  await import('./styles.css');
  const { default: App } = await import('./App');
  root.render(<App />);
} else {
  document.title = 'Cloud Ultra Studio';
  const { default: StudioApp } = await import('./studio/StudioApp');
  root.render(<StudioApp />);
}
