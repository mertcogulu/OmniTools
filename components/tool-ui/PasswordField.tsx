"use client";

/** A password input with a show/hide toggle. Nothing typed here is stored. */
import { Eye, EyeOff } from "lucide-react";
import { useId, useState } from "react";

export function PasswordField({
  label,
  value,
  onChange,
  testId,
  autoComplete,
  onEnter,
  showLabel,
  hideLabel,
  describedBy,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  testId: string;
  autoComplete: string;
  onEnter?: () => void;
  showLabel: string;
  hideLabel: string;
  describedBy?: string;
}) {
  const id = useId();
  const [show, setShow] = useState(false);
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      <div className="mt-1 flex gap-2">
        <input
          id={id}
          type={show ? "text" : "password"}
          className="input min-w-0 flex-1 font-mono"
          value={value}
          autoComplete={autoComplete}
          spellCheck={false}
          autoCapitalize="off"
          maxLength={127}
          aria-describedby={describedBy}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && onEnter) {
              e.preventDefault();
              onEnter();
            }
          }}
          data-testid={testId}
        />
        <button type="button" className="btn btn-ghost min-h-10 px-3" onClick={() => setShow((s) => !s)} aria-pressed={show} aria-label={show ? hideLabel : showLabel}>
          {show ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
        </button>
      </div>
    </div>
  );
}
