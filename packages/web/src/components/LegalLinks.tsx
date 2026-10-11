import Link from "next/link";

/** Privacy policy and Impressum: in every footer and under every email form. */
export function LegalLinks({ className = "legal-links" }: { className?: string }) {
  return (
    <nav className={className} aria-label="Legal">
      <Link href="/privacy">Privacy</Link>
      <Link href="/impressum">Impressum</Link>
    </nav>
  );
}
