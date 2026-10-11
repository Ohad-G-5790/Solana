import type { Faq } from "@/lib/faq";

/**
 * Questions and answers. Folded (the main page): each opens in place, the answer
 * stays in the page for search engines. Expanded (/faq): every answer in view.
 */
export function FaqList({ items, expanded = false }: { items: Faq[]; expanded?: boolean }) {
  if (expanded)
    return (
      <div className="faq expanded">
        {items.map((f) => (
          <div key={f.id} id={f.id} className="faq-item">
            <h3>{f.q}</h3>
            <p>{f.a}</p>
          </div>
        ))}
      </div>
    );
  return (
    <div className="faq">
      {items.map((f) => (
        <details key={f.id} id={f.id}>
          <summary>{f.q}</summary>
          <p>{f.a}</p>
        </details>
      ))}
    </div>
  );
}
