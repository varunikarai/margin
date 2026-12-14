/**
 * "Write MOC package": writes the review record for this change to Confluence (or refreshes
 * it: the same page, a new version) and links it from the item. Words as in the UI Kit panel.
 */
import { router } from "@forge/bridge";
import { useState } from "react";
import { plainError, utc } from "../../../src/frontend/look";
import { api } from "../data";
import { Banner } from "../parts/Banner";
import { Button } from "../parts/Button";
import type { PackageRef, PackageResult } from "../types";

function Out({ href, children }: { href: string; children: string }) {
  return (
    <a
      href={href}
      onClick={(e) => {
        e.preventDefault();
        void router.open(href);
      }}
    >
      {children}
    </a>
  );
}

export function MocPackage({ known, onWritten }: { known?: PackageRef | null; onWritten: () => void }) {
  const [writing, setWriting] = useState(false);
  const [result, setResult] = useState<PackageResult | undefined>();
  const write = async () => {
    setWriting(true);
    try {
      const r = await api.writePackage();
      setResult(r);
      if (!r.error) onWritten();
    } catch (e) {
      setResult({ error: `The MOC package could not be written: ${plainError(e)}` } as PackageResult);
    } finally {
      setWriting(false);
    }
  };
  const last = result && !result.error ? result : known;
  return (
    <section className="moc-package">
      <div className="moc-row">
        <Button kind="secondary" busy={writing} onClick={write}>
          {last ? "Update MOC package" : "Write MOC package"}
        </Button>
        {last ? (
          <p>
            <Out href={last.url}>{last.title}</Out>
            <span className="muted num">{` · ${last.verdict}${last.version ? ` · version ${last.version}` : ""} · written ${utc(last.at)}${
              last.wroteAs === "app" ? " by the Margin app" : ""
            }`}</span>
          </p>
        ) : (
          <p className="muted">The review record for sign-off, as a Confluence page.</p>
        )}
      </div>
      {!result && known?.warnings?.length ? (
        <Banner tone="warning" title="Last write of the MOC package">
          {known.warnings.map((w, i) => (
            <p key={i}>{w}</p>
          ))}
        </Banner>
      ) : null}
      {result?.error ? (
        <Banner tone="error" title="The MOC package was not written" onRetry={write}>
          <p>{plainError(result.error)}</p>
          <p>The verdict and its history are unaffected. Try again; if Confluence keeps refusing, check that the plant space exists and the app can write to it.</p>
        </Banner>
      ) : null}
      {result && !result.error ? (
        <Banner tone="success" title={result.outcome === "created" ? "MOC package written" : `MOC package updated${result.version ? ` (version ${result.version})` : ""}`}>
          <p>
            <Out href={result.url}>{`Open ${result.title}`}</Out>
          </p>
          {result.wroteAs === "app" ? <p>Confluence did not let your account write in the plant space, so the Margin app wrote the page for you.</p> : null}
          {(result.warnings ?? []).map((w, i) => (
            <p key={i}>{w}</p>
          ))}
        </Banner>
      ) : null}
    </section>
  );
}
