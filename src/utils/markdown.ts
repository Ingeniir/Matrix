import { Marked } from 'marked';

// GitHub Flavored Markdown : tableaux, cases à cocher, texte barré, liens automatiques.
const markdown = new Marked({ gfm: true });

// Le Markdown peut contenir du HTML brut (README téléchargé, dépôt cloné…) et le webview
// peut lire et écrire tout le disque : seule une liste fermée de balises est conservée.
const ALLOWED = new Set([
  'P', 'BR', 'HR', 'PRE', 'CODE', 'SPAN', 'DIV', 'EM', 'STRONG', 'B', 'I', 'S', 'DEL', 'INS',
  'MARK', 'KBD', 'SUB', 'SUP', 'BLOCKQUOTE', 'UL', 'OL', 'LI', 'INPUT', 'A',
  'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD',
  'DETAILS', 'SUMMARY',
]);
// Supprimées avec leur contenu ; toute autre balise inconnue est remplacée par son texte.
const DROPPED = new Set([
  'SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'TEMPLATE', 'SVG', 'MATH', 'LINK', 'META',
  'BASE', 'FORM', 'BUTTON', 'TEXTAREA', 'SELECT', 'NOSCRIPT', 'VIDEO', 'AUDIO', 'CANVAS',
]);
// Attributs conservés par balise ; tous les autres (style, on*, id, class…) sont retirés.
// `class` est interdit : un README pourrait sinon réutiliser les classes Tailwind de l'app
// (« fixed inset-0 z-50 ») pour recouvrir l'interface.
const ATTRIBUTES: Record<string, string[]> = {
  A: ['href'],
  CODE: ['class'], // filtré plus bas : seulement « language-xxx »
  INPUT: ['type', 'checked'],
  OL: ['start'],
  TH: ['align'],
  TD: ['align'],
  DETAILS: ['open'],
};

/** En-tête YAML (`---` … `---`) des tâches .matrix ou des articles : affiché en bloc de code. */
function withFrontMatter(source: string): string {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(source);
  if (!match) return source;
  return '```yaml\n' + match[1] + '\n```\n\n' + source.slice(match[0].length);
}

/** Ancre façon GitHub : « Mise à jour (v2) » → « mise-à-jour-v2 ». */
function slug(text: string): string {
  return text.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
}

function cleanElement(element: Element) {
  const tag = element.tagName;
  const kept = ATTRIBUTES[tag] ?? [];
  for (const { name } of [...element.attributes]) {
    if (!kept.includes(name)) element.removeAttribute(name);
  }

  switch (tag) {
    case 'CODE': {
      const language = element.getAttribute('class');
      if (language !== null && !/^language-[\w+#.-]+$/.test(language)) element.removeAttribute('class');
      break;
    }
    case 'A': {
      // Seules les ancres internes restent cliquables. Un lien externe ou vers un fichier
      // garde sa cible en info-bulle : le webview n'a pas le droit d'ouvrir une URL.
      const href = element.getAttribute('href') ?? '';
      if (!href.startsWith('#')) {
        element.removeAttribute('href');
        if (href) {
          element.setAttribute('title', href);
          element.setAttribute('data-target', href);
        }
      }
      break;
    }
    case 'INPUT':
      // Cases à cocher des listes de tâches, en lecture seule.
      if (element.getAttribute('type') !== 'checkbox') element.remove();
      else element.setAttribute('disabled', '');
      break;
    case 'OL':
      if (!/^\d+$/.test(element.getAttribute('start') ?? '')) element.removeAttribute('start');
      break;
    case 'TH':
    case 'TD':
      if (!/^(left|center|right)$/.test(element.getAttribute('align') ?? '')) element.removeAttribute('align');
      break;
  }
}

/** Image remplacée par son texte alternatif : la CSP bloque le distant, le local demanderait une commande Rust. */
function imagePlaceholder(image: Element): HTMLElement {
  const span = document.createElement('span');
  span.className = 'md-image';
  span.textContent = `🖼 ${image.getAttribute('alt') || 'image'}`;
  const src = image.getAttribute('src');
  if (src) span.title = src;
  return span;
}

/**
 * Markdown → HTML sûr à injecter dans l'aperçu.
 * Les titres reçoivent un `data-anchor` (et non un `id` : plusieurs aperçus restent montés
 * en même temps, les ids se répéteraient dans le document).
 */
export function renderMarkdown(source: string): string {
  const html = markdown.parse(withFrontMatter(source), { async: false }) as string;
  const body = new DOMParser().parseFromString(html, 'text/html').body;

  // Des feuilles vers la racine : un élément retiré n'est plus visité.
  for (const element of [...body.querySelectorAll('*')].reverse()) {
    if (DROPPED.has(element.tagName)) element.remove();
    else if (element.tagName === 'IMG') element.replaceWith(imagePlaceholder(element));
    else if (!ALLOWED.has(element.tagName)) element.replaceWith(...element.childNodes); // garde le texte
    else cleanElement(element);
  }

  // Dans l'ordre du document : le 2e « Installation » devient « installation-1 », comme GitHub.
  const seen = new Map<string, number>();
  for (const heading of body.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
    const base = slug(heading.textContent ?? '');
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    heading.setAttribute('data-anchor', count === 0 ? base : `${base}-${count}`);
  }

  return body.innerHTML;
}