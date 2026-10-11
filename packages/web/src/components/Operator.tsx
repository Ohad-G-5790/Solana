import { OPERATOR, OPERATOR_COMPLETE } from "@/lib/legal";

/** The operator's details, as the Impressum and the privacy policy show them. */
export function Operator() {
  if (!OPERATOR_COMPLETE) return <p className="muted">The operator&apos;s name, postal address and contact email are being added to this page.</p>;
  return (
    <address className="operator">
      <b>{OPERATOR.name}</b>
      {OPERATOR.representative ? <span>Represented by {OPERATOR.representative}</span> : null}
      {OPERATOR.address.map((line) => (
        <span key={line}>{line}</span>
      ))}
      <span>
        Email: <a href={`mailto:${OPERATOR.email}`}>{OPERATOR.email}</a>
      </span>
      {OPERATOR.phone ? <span>Phone: {OPERATOR.phone}</span> : null}
      {OPERATOR.register ? <span>{OPERATOR.register}</span> : null}
      {OPERATOR.vatId ? <span>VAT ID: {OPERATOR.vatId}</span> : null}
    </address>
  );
}
