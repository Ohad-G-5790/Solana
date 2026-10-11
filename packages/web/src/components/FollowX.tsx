import { X_HANDLE, X_URL } from "@/lib/site";

/** The X logo, in the text colour. */
export function XLogo({ size = 16 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden>
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  );
}

/**
 * Follow Greenroom on X: a round icon in the top bar, a button next to the
 * email sign-up, or a quiet link in footers.
 */
export function FollowX({ variant = "link", className = "", label }: { variant?: "icon" | "button" | "link"; className?: string; label?: string }) {
  const common = { href: X_URL, target: "_blank", rel: "noopener noreferrer" } as const;
  if (variant === "icon")
    return (
      <a {...common} className={`follow-x icon ${className}`} aria-label={`Follow ${X_HANDLE} on X`} title={`Follow ${X_HANDLE} on X`}>
        <XLogo size={15} />
      </a>
    );
  if (variant === "button")
    return (
      <a {...common} className={`btn outline big follow-x ${className}`}>
        <XLogo size={18} /> {label ?? `Follow ${X_HANDLE}`}
      </a>
    );
  return (
    <a {...common} className={`follow-x ${className}`}>
      <XLogo size={13} /> Follow us on X
    </a>
  );
}
