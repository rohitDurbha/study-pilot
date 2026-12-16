'use client';

import React, { useEffect, useId, useState } from 'react';

/** Mermaid takes plain colours, so the palette is read from the page's own variables. */
function themeVariables() {
  const style = getComputedStyle(document.documentElement);
  const color = (name: string) => style.getPropertyValue(name).trim();
  return {
    darkMode: document.documentElement.classList.contains('dark'),
    background: color('--surface'),
    primaryColor: color('--sky-soft'),
    primaryTextColor: color('--ink'),
    primaryBorderColor: color('--sky'),
    secondaryColor: color('--mint-soft'),
    tertiaryColor: color('--sun-soft'),
    lineColor: color('--ink-soft'),
    textColor: color('--ink'),
    // The timeline colours each period on its own scale.
    ...Object.fromEntries(
      ['--sky-soft', '--mint-soft', '--sun-soft', '--coral-soft'].flatMap((name, i) =>
        [i, i + 4, i + 8].flatMap((n) => [
          [`cScale${n}`, color(name)],
          [`cScaleLabel${n}`, color('--ink')],
        ]),
      ),
    ),
  };
}

/** True while the page shows its dark theme, kept up to date when it is switched. */
function useIsDark(): boolean {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const root = document.documentElement;
    const update = () => setDark(root.classList.contains('dark'));
    update();
    const observer = new MutationObserver(update);
    observer.observe(root, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);
  return dark;
}

// Mermaid keeps one global configuration, so drawings take turns.
let queue: Promise<unknown> = Promise.resolve();

function draw(id: string, code: string): Promise<string> {
  const run = async () => {
    const { default: mermaid } = await import('mermaid');
    mermaid.initialize({
      startOnLoad: false,
      // Labels are encoded and scripts and links are turned off.
      securityLevel: 'strict',
      suppressErrorRendering: true,
      theme: 'base',
      themeVariables: themeVariables(),
      fontFamily: 'ui-sans-serif, system-ui, sans-serif',
    });
    return (await mermaid.render(id, code)).svg;
  };
  const result = queue.then(run, run);
  queue = result.catch(() => undefined);
  return result;
}

/** A wide diagram keeps three quarters of its size on a phone and scrolls, so its labels stay readable. */
function smallestWidth(svg: string): number {
  const width = Number(/viewBox="[-\d.]+ [-\d.]+ ([\d.]+)/.exec(svg)?.[1]);
  return width > 0 ? Math.round(width * 0.75) : 0;
}

/**
 * A Mermaid diagram in the colours of the current theme. Mermaid is loaded the
 * first time one is shown. When it refuses the code, the fallback is shown.
 */
export default function Diagram({ code, label, fallback }: { code: string; label: string; fallback: React.ReactNode }) {
  const id = `sp-diagram-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const dark = useIsDark();
  const [svg, setSvg] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let current = true;
    setFailed(false);
    draw(id, code)
      .then((drawn) => { if (current) setSvg(drawn); })
      .catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [id, code, dark]);

  if (failed) return <>{fallback}</>;
  if (!svg) return <div className="sp-shimmer h-40 w-full rounded-2xl" aria-hidden="true" />;
  return (
    <div
      role="img"
      aria-label={label}
      className="overflow-x-auto"
    >
      <div
        className="[&_svg]:mx-auto [&_svg]:block [&_svg]:h-auto"
        style={{ minWidth: smallestWidth(svg) }}
        dangerouslySetInnerHTML={{ __html: svg }}
      />
    </div>
  );
}
