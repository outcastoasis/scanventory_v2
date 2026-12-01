import { useEffect, useRef } from "react";

const ScannerHandler = ({ onScan }) => {
  const bufferRef = useRef("");
  const lastKeyTimeRef = useRef(Date.now());

  useEffect(() => {
    const handleKeyPress = (e) => {
      if (e.ctrlKey || e.altKey || e.metaKey || e.isComposing || e.repeat) return;
      const now = Date.now();

      // Reset, wenn zu viel Zeit zwischen zwei Tasten vergangen ist
      if (now - lastKeyTimeRef.current > 1000) {
        bufferRef.current = "";
      }

      lastKeyTimeRef.current = now;

      // Wenn Enter oder ähnliche Taste erkannt wurde → Scan abschliessen
      if (
        e.key === "Enter" ||
        e.key === "\r" ||
        e.keyCode === 13 ||
        e.code === "NumpadEnter" ||
        e.code === "Enter"
      ) {
        const scanned = bufferRef.current.trim();
        bufferRef.current = "";
        const editable = e.target instanceof Element && e.target.closest("input, textarea, [contenteditable='true']");
        if (scanned && (!editable || /^(usr|tool|dur|cancel|return|reload)/i.test(scanned))) {
          // Scanner-Enter darf weder einen fokussierten Button klicken noch ein Formular absenden.
          e.preventDefault();
          e.stopPropagation();
          void onScan(scanned);
        }
      } else if (e.key === "Backspace") {
        bufferRef.current = bufferRef.current.slice(0, -1);
      } else if (e.key.length === 1 && bufferRef.current.length <= 512) {
        bufferRef.current += e.key;
      }
    };

    window.addEventListener("keydown", handleKeyPress, true);
    return () => window.removeEventListener("keydown", handleKeyPress, true);
  }, [onScan]);

  return null; // Kein sichtbares UI-Element
};

export default ScannerHandler;
