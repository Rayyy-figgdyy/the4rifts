import type { ReactNode } from "react";
import { InfoTip } from "./InfoTip";

/** Numbered step heading in the zone drawer, with an optional (i) tip. */
export function StepHeading({ n, children, tip }: { n: number; children: ReactNode; tip?: ReactNode }) {
  return (
    <h3 className="step-h">
      <span className="step-n" aria-hidden="true">
        {n}
      </span>
      {children}
      {tip && <InfoTip>{tip}</InfoTip>}
    </h3>
  );
}
