import { useEffect, useMemo, useSyncExternalStore } from "react";
import { getToken } from "../utils/authUtils";
import { createScanFlow } from "../utils/scanFlow";

export default function useScanFlow(apiUrl) {
  const flow = useMemo(() => createScanFlow({
    request: (path, options) => {
      const token = getToken();
      const headers = { ...options.headers };
      if (token) headers.Authorization = `Bearer ${token}`;
      return fetch(`${apiUrl}${path}`, { ...options, headers });
    },
    onSaved: () => window.dispatchEvent(new CustomEvent("scanventory:reservations:refresh")),
    onReload: () => window.location.reload(),
    onReset: () => window.scrollTo(0, 0),
  }), [apiUrl]);
  const state = useSyncExternalStore(flow.subscribe, flow.getSnapshot);

  useEffect(() => {
    const checkInactivity = () => flow.checkInactivity();
    window.addEventListener("focus", checkInactivity);
    document.addEventListener("visibilitychange", checkInactivity);
    return () => {
      window.removeEventListener("focus", checkInactivity);
      document.removeEventListener("visibilitychange", checkInactivity);
      flow.dispose();
    };
  }, [flow]);

  return { ...state, handleScan: flow.scan, cancelScan: flow.cancel };
}
