const COINS = [
  { key: "gold", label: "Gold", unit: "g" },
  { key: "silver", label: "Silber", unit: "s" },
  { key: "copper", label: "Kupfer", unit: "c" },
] as const;

/** Betrag in Kupfer als Gold/Silber/Kupfer mit Münz-Icons; negative Beträge mit Minus. */
export default function Money({ copper }: { copper: number | null | undefined }) {
  if (copper === null || copper === undefined) return <>–</>;
  const abs = Math.abs(Math.round(copper));
  if (abs === 0) return <>–</>;
  const amounts = [Math.floor(abs / 10_000), Math.floor((abs % 10_000) / 100), abs % 100];
  const first = amounts.findIndex((a) => a > 0);
  return (
    <span className="money">
      {copper < 0 && <span title="Gewinn">−</span>}
      {COINS.map((coin, i) =>
        i < first ? null : (
          <span key={coin.key} className="coin">
            {amounts[i].toLocaleString("de-DE")}
            {/* Der Alt-Text hält die Einheit für Screenreader, Crawler und Agents lesbar. */}
            {/* eslint-disable-next-line @next/next/no-img-element -- 16-px-Icon */}
            <img src={`/coins/${coin.key}.png`} alt={coin.unit} title={coin.label} width={14} height={14} />
          </span>
        ),
      )}
    </span>
  );
}
