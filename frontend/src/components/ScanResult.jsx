import { useEffect, useRef } from "react";
import "../styles/ScanResult.css";

export default function ScanResult({ result, compact = false, contextual = false, fading = false, announce = true }) {
  const resultRef = useRef(null);

  useEffect(() => {
    if (!compact) resultRef.current?.scrollIntoView({ block: "nearest" });
  }, [compact, result.id]);

  return (
    <section
      ref={resultRef}
      className={`scan-result ${compact ? "scan-result--compact" : "scan-result--active"} scan-result--${result.type}${fading ? " scan-result--fading" : ""}`}
      role={!announce || (compact && !contextual) ? undefined : result.type === "error" ? "alert" : "status"}
      aria-atomic={announce && (!compact || contextual) ? "true" : undefined}
    >
      <div className="scan-result-content">
        <p className="scan-result-label">
          {result.detached ? "Ergebnis vorheriger Vorgang" : compact ? "Letztes Ergebnis" : "Scan-Ergebnis"}
        </p>
        <h3 className="scan-result-title">{result.title}</h3>
        {result.reason && <p className="scan-result-reason">{result.reason}</p>}
        {result.details.length > 0 && (
          <dl className="scan-result-details">
            {result.details.map(({ label, value }) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        )}
        {(!compact || contextual) && (
          <div className="scan-result-footer">
            <p className="scan-result-next-step">{result.nextStep}</p>
          </div>
        )}
      </div>
    </section>
  );
}
