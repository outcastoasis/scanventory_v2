import { useEffect, useRef } from "react";
import QRCode from "qrcode";

export default function DurationQrTile({ code, label, onPick }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    QRCode.toCanvas(canvasRef.current, code, { width: 200, margin: 1 }).catch(() => {});
  }, [code]);

  return (
    <button className="duration-tile" type="button" onClick={onPick} aria-label={label}>
      <canvas ref={canvasRef} />
      <span className="duration-tile-label">{label}</span>
    </button>
  );
}
