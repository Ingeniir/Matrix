import { useDeferredValue, useEffect, useMemo, useRef, type MouseEvent } from 'react';
import { renderMarkdown } from '../utils/markdown';
import './MarkdownPreview.css';

type MarkdownPreviewProps = {
  /** Texte affiché : le brouillon en cours, pas seulement le disque. */
  text: string;
};

export default function MarkdownPreview({ text }: MarkdownPreviewProps) {
  // Long fichier : l'analyse passe après les rendus urgents, l'interface ne gèle pas.
  const deferred = useDeferredValue(text);
  const html = useMemo(() => renderMarkdown(deferred), [deferred]);
  const container = useRef<HTMLDivElement>(null);
  // Monté au passage en mode Visualiser : l'éditeur masqué perd le focus, l'aperçu le reprend
  // (défilement au clavier, et le raccourci de mode reste capté par FilePreview).
  useEffect(() => { container.current?.focus(); }, []);

  // Ancres (#section) : défilement dans cet aperçu seulement. Les autres liens n'ont pas
  // de href (cf. renderMarkdown), le webview ne navigue donc jamais.
  function onClick(event: MouseEvent<HTMLDivElement>) {
    const link = (event.target as HTMLElement).closest('a[href^="#"]');
    if (!link) return;
    event.preventDefault();
    let anchor: string;
    try {
      anchor = decodeURIComponent(link.getAttribute('href')!.slice(1)).toLowerCase();
    } catch {
      return; // « %E0 » isolé : ancre invalide, on ignore le clic.
    }
    container.current
      ?.querySelector(`[data-anchor="${CSS.escape(anchor)}"]`)
      ?.scrollIntoView({ block: 'start' });
  }

  return (
    <div
      ref={container}
      tabIndex={0}
      aria-label="Aperçu Markdown"
      className="markdown-preview h-full overflow-auto px-4 py-4 outline-none"
      onClick={onClick}
      // HTML déjà nettoyé par renderMarkdown (liste fermée de balises et d'attributs).
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}