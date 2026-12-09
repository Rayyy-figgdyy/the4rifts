/**
 * Small inline icons, drawn as SVG so they look the same on every device. Text symbols such as ✓ and ✦ depend on the
 * viewer's fonts (neither is in Inter or Plus Jakarta Sans) and can show as empty boxes where no font has them.
 */
interface IconProps {
  size?: number;
  className?: string;
}

/** Check mark, for "Added to Island Plan" and "Target Met". */
export function CheckIcon({ size = 12, className = "" }: IconProps) {
  return (
    <svg className={`icon ${className}`} width={size} height={size} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M2.2 6.4 4.8 9 9.8 3.2" />
    </svg>
  );
}

/** Four-point sparkle, for AI Auto-Optimize. */
export function SparkleIcon({ size = 13, className = "" }: IconProps) {
  return (
    <svg className={`icon ${className}`} width={size} height={size} viewBox="0 0 12 12" fill="currentColor" aria-hidden="true" focusable="false">
      <path d="M6 0.6c.35 2.55 1.3 3.9 4.9 5.4-3.6 1.5-4.55 2.85-4.9 5.4-.35-2.55-1.3-3.9-4.9-5.4C4.7 4.5 5.65 3.15 6 .6Z" />
    </svg>
  );
}

/** Right arrow for before → after readings. */
export function ArrowIcon({ size = 14, className = "" }: IconProps) {
  return (
    <svg className={`icon ${className}`} width={size} height={(size * 10) / 14} viewBox="0 0 14 10" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M1 5h11M8.5 1.5 12 5l-3.5 3.5" />
    </svg>
  );
}
