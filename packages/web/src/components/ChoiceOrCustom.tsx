"use client";

import { useEffect, useState, type ReactNode } from "react";

/**
 * A row of choices with one more for "your own number": picking it opens a box
 * to type the value (a room of 450, a share of 28%, a ticket over €50).
 */
export function ChoiceOrCustom({
  options,
  value,
  onChange,
  label,
  customText,
  unit,
  min = 1,
  max,
  chip = false,
}: {
  options: { value: number; label: ReactNode }[];
  value: number;
  onChange: (v: number) => void;
  /** What the value is, for screen readers ("Room capacity"). */
  label: string;
  /** The extra choice's text ("Custom", "More than €50"). */
  customText: string;
  /** Shown after the box ("people", "%", "€"). */
  unit?: string;
  min?: number;
  max?: number;
  chip?: boolean;
}) {
  const known = options.some((o) => o.value === value);
  const [custom, setCustom] = useState(!known);
  const [text, setText] = useState(known ? "" : String(value));
  // a value set from outside (an agent's rules, a saved booking) that is not one of the choices: show it in the box
  useEffect(() => {
    if (!known && !custom) {
      setCustom(true);
      setText(String(value));
    }
  }, [known, custom, value]);
  const cls = chip ? "chip" : "choice";
  const commit = (raw: string) => {
    setText(raw);
    const n = Number(raw.replace(",", "."));
    if (Number.isFinite(n) && n >= min && (max === undefined || n <= max)) onChange(Math.round(n * 100) / 100);
  };
  const n = Number(text.replace(",", "."));
  const bad = custom && text !== "" && (!Number.isFinite(n) || n < min || (max !== undefined && n > max));
  return (
    <div className="choices" role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          className={`${cls} ${!custom && value === o.value ? "on" : ""}`}
          onClick={() => {
            setCustom(false);
            onChange(o.value);
          }}
          aria-pressed={!custom && value === o.value}
        >
          {o.label}
        </button>
      ))}
      <button className={`${cls} ${custom ? "on" : ""}`} onClick={() => setCustom(true)} aria-pressed={custom}>
        {customText}
      </button>
      {custom ? (
        <span className="custom-box">
          <input
            className="input"
            inputMode="decimal"
            value={text}
            autoFocus
            placeholder={String(min)}
            onChange={(e) => commit(e.target.value)}
            aria-label={`${label}: your own value${unit ? ` (${unit})` : ""}`}
            aria-invalid={bad}
          />
          {unit ? <span className="small muted">{unit}</span> : null}
          {bad ? (
            <span className="small warn">
              {min}
              {max !== undefined ? ` to ${max}` : " or more"}
            </span>
          ) : null}
        </span>
      ) : null}
    </div>
  );
}
