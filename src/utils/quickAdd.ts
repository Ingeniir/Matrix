import type { NewTask, TaskPriority } from '../types/tasks';

const PRIORITIES: Record<string, TaskPriority> = {
  high: 'high', h: 'high', haute: 'high', '1': 'high',
  medium: 'medium', m: 'medium', moyenne: 'medium', '2': 'medium',
  low: 'low', l: 'low', basse: 'low', b: 'low', '3': 'low',
};

/**
 * Saisie rapide : « Corriger le login !high #auth #bug @private » → titre, priorité, tags
 * et visibilité. Un mot-clé inconnu (« !urgent », « @bob ») reste dans le titre.
 * Défauts : priorité moyenne, tâche partagée.
 */
export function parseQuickAdd(line: string): NewTask {
  const task: NewTask = { title: '', priority: 'medium', visibility: 'shared', tags: [], body: '' };
  const words: string[] = [];
  for (const word of line.trim().split(/\s+/).filter(Boolean)) {
    const lower = word.toLowerCase();
    if (lower.startsWith('!') && PRIORITIES[lower.slice(1)]) {
      task.priority = PRIORITIES[lower.slice(1)];
    } else if (/^#[\p{L}\p{N}_\-/.]+$/u.test(word)) {
      if (!task.tags.includes(word.slice(1))) task.tags.push(word.slice(1));
    } else if (['@private', '@privee', '@privée', '@prive', '@privé'].includes(lower)) {
      task.visibility = 'private';
    } else if (['@shared', '@partagee', '@partagée'].includes(lower)) {
      task.visibility = 'shared';
    } else {
      words.push(word);
    }
  }
  task.title = words.join(' ');
  return task;
}
