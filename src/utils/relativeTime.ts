const RELATIVE = new Intl.RelativeTimeFormat("fr", { numeric: "auto" });

// « il y a 5 minutes », « hier »… à partir de secondes Unix.
export function relativeTime(seconds: number): string {
  const delta = seconds - Date.now() / 1000;
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ["year", 31536000],
    ["month", 2592000],
    ["day", 86400],
    ["hour", 3600],
    ["minute", 60],
  ];
  for (const [unit, size] of units) {
    if (Math.abs(delta) >= size) return RELATIVE.format(Math.round(delta / size), unit);
  }
  return "à l'instant";
}
