import { Icon } from '@iconify/react';
import { useEffect, useMemo } from 'react';
import { LSPPlugin } from '@codemirror/lsp-client';

import type { LocationGroup } from './LocationList';
import LocationsView, { countOf, plural } from './LocationsView';
import { useActiveEditor, useEditorActivity } from '../utils/activeEditor';
import type { OpenLocation } from '../utils/editorNavigation';
import { runningServers } from '../utils/languageServer';
import { refreshProjectProblems, useProjectProblems, type FileProblems } from '../utils/projectProblems';

const ERROR = <Icon icon="hugeicons:cancel-circle" aria-label="erreur" className="size-3.5 shrink-0 text-red-400" />;
const WARNING = <Icon icon="hugeicons:alert-02" aria-label="avertissement" className="size-3.5 shrink-0 text-amber-300" />;
const INFO = <Icon icon="hugeicons:information-circle" aria-label="information" className="size-3.5 shrink-0 text-sky-400" />;

// Au-delà, la liste ne se lit plus et ralentit l'affichage.
const MAX_SHOWN = 1000;

const severityOf = ({ severity }: { severity?: number }) => severity ?? 1;
const worst = ({ diagnostics }: FileProblems) => Math.min(...diagnostics.map(severityOf));

function toGroups(problems: FileProblems[]): LocationGroup[] {
  let left = MAX_SHOWN;
  // Fichiers en erreur d'abord, puis l'ordre des chemins.
  return [...problems]
    .sort((a, b) => worst(a) - worst(b) || a.path.localeCompare(b.path))
    .map(({ path, diagnostics }) => {
      const locations = [...diagnostics]
        .sort((a, b) => a.range.start.line - b.range.start.line)
        .slice(0, left)
        .map(item => ({
          position: item.range.start,
          text: [item.message.split('\n')[0], [item.source, item.code].filter(Boolean).join(' ')].filter(Boolean).join('  · '),
          from: 0,
          to: 0,
          icon: severityOf(item) === 1 ? ERROR : severityOf(item) === 2 ? WARNING : INFO,
        }));
      left -= locations.length;
      return { path, locations };
    })
    .filter(group => group.locations.length > 0);
}

/** Problèmes signalés par les serveurs de langage lancés, dans tous leurs fichiers. */
export default function ProblemsView({ request, onOpen }: { request: number; onOpen: OpenLocation }) {
  const problems = useProjectProblems();
  const groups = useMemo(() => toGroups(problems), [problems]);

  // Nouveau fichier affiché ou serveur qui vient de se connecter : l'analyse est redemandée.
  const view = useActiveEditor()?.view;
  useEditorActivity();
  const client = view && LSPPlugin.get(view)?.client;
  useEffect(refreshProjectProblems, [view, client, request]);

  const count = (severity: number) =>
    problems.reduce((total, { diagnostics }) => total + diagnostics.filter(item => severityOf(item) === severity).length, 0);
  const total = problems.reduce((sum, { diagnostics }) => sum + diagnostics.length, 0);
  const servers = runningServers();
  const status = servers.length === 0 ? 'Aucun serveur de langage lancé : affiche un fichier du projet.'
    : total === 0 ? 'Aucun problème signalé.'
    : `${plural(count(1), 'erreur')}, ${plural(count(2), 'avertissement')} dans ${plural(problems.length, 'fichier')}`
      + (total > countOf(groups) ? ` (${MAX_SHOWN} premiers affichés)` : '');
  // Dossier commun le plus haut : ses fichiers s'affichent en chemin relatif.
  const root = servers.map(server => server.root).sort((a, b) => a.length - b.length)[0] ?? null;

  return <LocationsView label="Problèmes" status={status} groups={groups} root={root} request={request} onOpen={onOpen} />;
}
