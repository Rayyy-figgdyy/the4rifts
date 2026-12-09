import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import type { OptimizedReason } from "./impact";

/** One before → after reading. */
export interface BeforeAfter {
  label: string;
  before: string;
  after: string;
  /** The after value meets its goal (shown green). */
  ok: boolean;
}

interface Props {
  /** Zone name, e.g. "Jurong West (Kian Teck)". */
  zone: string;
  readings: BeforeAfter[];
  /** Bold-lead bullets: the recommended actions and why (at most 3). */
  reasons: OptimizedReason[];
  /** One line under the bullets: what the plan reaches, or the closest estimate. */
  outcome?: string;
  /** One short sentence on walkway shade or comfort for the people who use the zone. */
  takeaway: string;
  /** There is something to apply (the zone has actions that fit and isn't already healthy). */
  canApply: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * The AI Action Plan as a centred modal with a confirmation step. Nothing changes until Confirm & Apply Plan: then the
 * recommended actions are ticked, the zone joins the Island Plan, and the drawer and map update. Cancel, ×, Esc or a
 * click on the backdrop close it without changing anything. Portalled to <body> so it sits above the drawer and
 * Ranger Ah Boy.
 */
export function AiPlanModal({ zone, readings, reasons, outcome, takeaway, canApply, onConfirm, onCancel }: Props) {
  const confirmRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    (canApply ? confirmRef.current : closeRef.current)?.focus();
    // Esc closes the modal only (captured first, so the app's own Esc doesn't also close the zone drawer).
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onCancel();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
    };
  }, [canApply, onCancel]);

  return createPortal(
    <div className="ai-modal-backdrop" onClick={onCancel}>
      <div className="ai-modal" role="dialog" aria-modal="true" aria-labelledby="ai-modal-title" onClick={(e) => e.stopPropagation()}>
        <div className="ai-modal-head">
          <div>
            <div className="ai-modal-kicker">AI Action Plan</div>
            <h2 id="ai-modal-title">{zone}</h2>
          </div>
          <button ref={closeRef} className="close" onClick={onCancel} aria-label="Close without applying">
            ×
          </button>
        </div>

        <div className="ai-readings">
          {readings.map((r) => (
            <div key={r.label} className="ai-reading">
              <span className="ai-reading-label">{r.label}</span>
              <span className="ai-reading-values">
                <span className="ai-before">{r.before}</span>
                <svg className="ai-arrow" width="14" height="10" viewBox="0 0 14 10" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M1 5h11M8.5 1.5 12 5l-3.5 3.5" />
                </svg>
                <span className="sr-only">to</span>
                <b className={r.ok ? "ok" : ""}>{r.after}</b>
              </span>
            </div>
          ))}
        </div>

        {reasons.length > 0 && (
          <section className="ai-modal-section">
            <h3>Recommended Actions</h3>
            <ul className="optimize-list">
              {reasons.slice(0, 3).map((r) => (
                <li key={r.option}>
                  <b>{r.title}:</b> {r.text}
                </li>
              ))}
            </ul>
            {outcome && <p className="ai-outcome">{outcome}</p>}
          </section>
        )}
        {reasons.length === 0 && outcome && <p className="ai-outcome solo">{outcome}</p>}

        <section className="ai-modal-section">
          <h3>Citizen Takeaway</h3>
          <p className="ai-takeaway">{takeaway}</p>
        </section>

        <div className="ai-modal-actions">
          <button className="ai-cancel" onClick={onCancel}>
            Cancel
          </button>
          {canApply && (
            <button ref={confirmRef} className="ai-confirm" onClick={onConfirm}>
              Confirm &amp; Apply Plan
            </button>
          )}
        </div>
        <p className="ai-modal-foot muted tiny">Estimates from our cooling model and fixed rules; no chatbot.</p>
      </div>
    </div>,
    document.body,
  );
}
