import type { ReactNode } from "react";

export interface RecommendedItem {
  key: string;
  label: ReactNode;
  why: ReactNode;
}

/** "Recommended" at the top of a decision: who to say yes to first, and why, before the full list. */
export function Recommendation({ title, lead, items, more, action }: { title: string; lead?: ReactNode; items: RecommendedItem[]; more?: number; action?: ReactNode }) {
  if (!items.length) return null;
  return (
    <div className="recommend" role="region" aria-label="Recommendation">
      <span className="recommend-tag">
        <i aria-hidden>★</i> Recommended
      </span>
      <b className="recommend-title">{title}</b>
      {lead ? <p className="small muted">{lead}</p> : null}
      <ol>
        {items.map((i) => (
          <li key={i.key}>
            <b>{i.label}</b>
            <span className="small muted">{i.why}</span>
          </li>
        ))}
      </ol>
      {more ? <p className="micro muted">and {more} more in the list below</p> : null}
      {action ? <div className="row recommend-actions">{action}</div> : null}
    </div>
  );
}
