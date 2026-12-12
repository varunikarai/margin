import type { ButtonHTMLAttributes } from "react";
import "./parts.css";

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  kind: "primary" | "secondary" | "text";
  /** Waiting on the backend: the button says "Working…" and cannot be pressed again. */
  busy?: boolean;
};

/** The only three button styles: primary (ink fill), secondary (outline), text. */
export function Button({ kind, busy = false, disabled, children, className, type = "button", ...rest }: Props) {
  return (
    <button
      {...rest}
      type={type}
      className={`btn btn-${kind}${className ? ` ${className}` : ""}`}
      disabled={busy || disabled}
      aria-busy={busy || undefined}
    >
      {busy ? "Working…" : children}
    </button>
  );
}
