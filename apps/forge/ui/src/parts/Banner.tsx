import type { ReactNode } from "react";
import { Button } from "./Button";
import "./parts.css";

/** A message band: error (red rule), warning (amber), info (dim). Words come from the backend or look.ts. */
export function Banner({
  tone,
  title,
  children,
  onRetry,
  alert = false,
}: {
  tone: "error" | "warning" | "info" | "success";
  title?: string;
  children?: ReactNode;
  onRetry?: () => void;
  /** Announce it to a screen reader as it appears (errors always are). */
  alert?: boolean;
}) {
  return (
    <div className={`banner banner-${tone}`} role={tone === "error" || alert ? "alert" : undefined}>
      {title ? <p className="banner-title">{title}</p> : null}
      {children}
      {onRetry ? (
        <Button kind="secondary" onClick={onRetry}>
          Retry
        </Button>
      ) : null}
    </div>
  );
}
