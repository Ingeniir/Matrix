import { symbolKind } from '../utils/symbolKinds';

/** Genre d'un symbole : lettre colorée, nom du genre pour les lecteurs d'écran. */
export default function SymbolBadge({ kind }: { kind: number }) {
  const { letter, color, label } = symbolKind(kind);
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      style={{ color, backgroundColor: `${color}22` }}
      className="min-w-[1.6em] shrink-0 rounded-[3px] px-0.5 text-center font-mono text-[11px] leading-4 font-bold"
    >
      {letter}
    </span>
  );
}
