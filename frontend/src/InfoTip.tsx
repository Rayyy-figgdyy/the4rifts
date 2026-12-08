import type { ReactNode } from "react";

/** Small (i) icon that shows a note on hover or keyboard focus. */
export function InfoTip({ children, label = "More information" }: { children: ReactNode; label?: string }) {
  return (
    <span className="infotip">
      <button type="button" className="infotip-btn" aria-label={label}>
        i
      </button>
      <span className="infotip-body" role="tooltip">
        {children}
      </span>
    </span>
  );
}
