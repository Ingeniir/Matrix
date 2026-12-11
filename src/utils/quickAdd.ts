import type { NewTask, TaskPriority, TaskVisibility } from '../types/tasks';

const PRIORITIES: Record<string, TaskPriority> = {
  high: 'high', h: 'high', haute: 'high', '1': 'high',
  medium: 'medium', m: 'medium', moyenne: 'medium', '2': 'medium',
  low: 'low', l: 'low', basse: 'low', b: 'low', '3': 'low',
};

const VISIBILITIES: Record<string, TaskVisibility> = {
  '@private': 'private', '@privee': 'private', '@privée': 'private', '@prive': 'private', '@privé': 'private',
  '@shared': 'shared', '@partagee': 'shared', '@partagée': 'shared',
};

/** Morceau de la saisie : mot-clé reconnu, mot du titre, ou espaces. */
export type QuickAddToken =
  | { kind: 'priority'; text: string; priority: TaskPriority }
  | { kind: 'tag'; text: string }
  | { kind: 'visibility'; text: string; visibility: TaskVisibility }
  | { kind: 'text'; text: string };

/** Découpe la saisie en gardant les espaces : la coloration réaffiche le texte à l'identique. */
export function quickAddTokens(line: string): QuickAddToken[] {
  return line.split(/(\s+)/).filter(Boolean).map((text): QuickAddToken => {
    const lower = text.toLowerCase();
    const priority = lower.startsWith('!') ? PRIORITIES[lower.slice(1)] : undefined;
    if (priority) return { kind: 'priority', text, priority };
    if (/^#[\p{L}\p{N}_\-/.]+$/u.test(text)) return { kind: 'tag', text };
    if (VISIBILITIES[lower]) return { kind: 'visibility', text, visibility: VISIBILITIES[lower] };
    return { kind: 'text', text };
  });
}

/** Mot sous le curseur (de `start` à `end`) et ce qui peut le compléter. */
export interface QuickAddCompletion {
  start: number;
  end: number;
  options: string[];
}

/**
 * Complétions du mot qui finit au curseur : « ! » → priorités, « # » → tags existants,
 * « @ » → visibilités. Rien si le mot est déjà complet ou ne commence pas par un de ces signes.
 */
export function quickAddCompletion(line: string, caret: number, tags: string[]): QuickAddCompletion | null {
  const start = line.slice(0, caret).search(/\S*$/);
  const after = line.slice(caret).search(/\s|$/);
  const end = caret + after;
  const word = line.slice(start, caret).toLowerCase();
  const pool = word.startsWith('!') ? ['!high', '!medium', '!low']
    : word.startsWith('#') ? tags.map(tag => `#${tag}`)
    : word.startsWith('@') ? ['@private', '@shared']
    : [];
  const options = pool.filter(option => option.toLowerCase().startsWith(word) && option.toLowerCase() !== word);
  return options.length ? { start, end, options } : null;
}

/**
 * Saisie rapide : « Corriger le login !high #auth #bug @private » → titre, priorité, tags
 * et visibilité. Un mot-clé inconnu (« !urgent », « @bob ») reste dans le titre.
 * Défauts : priorité moyenne, tâche partagée.
 */
export function parseQuickAdd(line: string): NewTask {
  const task: NewTask = { title: '', priority: 'medium', visibility: 'shared', tags: [], body: '' };
  const words: string[] = [];
  for (const token of quickAddTokens(line)) {
    if (token.kind === 'priority') task.priority = token.priority;
    else if (token.kind === 'visibility') task.visibility = token.visibility;
    else if (token.kind === 'tag') {
      if (!task.tags.includes(token.text.slice(1))) task.tags.push(token.text.slice(1));
    } else if (token.text.trim()) words.push(token.text);
  }
  task.title = words.join(' ');
  return task;
}
