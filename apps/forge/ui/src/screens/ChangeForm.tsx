/**
 * The proposed change as a datasheet: one row per field this kind of equipment has, with the
 * register's value, the proposed value and the unit. A typed value strikes the register's value
 * through. The warnings while typing and the words around them are the UI Kit form's.
 */
import { useState } from "react";
import { magnitudeWarning } from "../../../src/frontend/magnitude";
import { NEEDED_TEXT, shutoffHeadHelper } from "../../../src/frontend/next";
import { plainError } from "../../../src/frontend/look";
import { api } from "../data";
import { Banner } from "../parts/Banner";
import { Button } from "../parts/Button";
import type { EquipmentOption, PanelData, Proposal } from "../types";
import { BLOCKABLE_OPTIONS, CLOSABLE_KINDS, FIELDS, TYPE_OPTIONS, forEquipment, splitLabel } from "./proposalFields";
import "./form.css";

/** The leading number of "240 mm" or "9.9974 barg (recorded as 145 psig)", to tell a typed change from the same value. */
const lead = (s: string | undefined) => (s ? Number.parseFloat(s) : Number.NaN);

export function ChangeForm({
  equipment,
  initial,
  needed = [],
  onSaved,
  onCancel,
}: {
  equipment: EquipmentOption[];
  initial: Proposal;
  /** Fields the last check is waiting for (next.ts neededFields): marked in the form. */
  needed?: string[];
  onSaved: (d: PanelData) => void;
  onCancel?: () => void;
}) {
  const [p, setP] = useState<Proposal>({ changeType: "permanent", ...initial });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const set = (k: string, v: string | undefined) => setP((prev) => ({ ...prev, [k]: v }));
  const eq = equipment.find((e) => e.tag === p.assetTag);
  const fields = FIELDS.filter((f) => f.kinds.includes(eq?.kind ?? "pump"));

  const save = async () => {
    // A permanent change has no end date: the field is hidden, so a date typed before is not sent.
    const { expiry, ...rest } = p;
    const proposal: Proposal = p.changeType === "temporary" && expiry !== undefined ? p : rest;
    setSaving(true);
    setError(undefined);
    try {
      const r = await api.saveChange(proposal);
      if (r.error) setError(plainError(r.error));
      else onSaved(r);
    } catch (e) {
      setError(`The change could not be saved: ${plainError(e)}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="change-form"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <h2 className="form-title">Proposed change</h2>
      {equipment.length === 0 ? (
        <Banner tone="warning" title="No equipment to choose from">
          <p>
            Margin checks a change against the plant's equipment register, and it could not read any equipment. A Jira administrator can import the register
            at Jira settings, Apps, Margin equipment register; until then a change cannot be checked.
          </p>
        </Banner>
      ) : null}

      <div className="form-field">
        <label className="label" htmlFor="margin-asset">
          Equipment
        </label>
        <select id="margin-asset" value={p.assetTag ?? ""} onChange={(e) => setP((prev) => forEquipment(prev, e.target.value || undefined, equipment))}>
          <option value="">Choose the equipment being changed</option>
          {equipment.map((e) => (
            <option key={e.tag} value={e.tag}>
              {e.label}
            </option>
          ))}
        </select>
        {equipment.length > 0 ? <p className="muted">{`${equipment.length} items in the equipment register`}</p> : null}
      </div>

      <fieldset className="form-field form-type">
        <legend className="label">Type</legend>
        {TYPE_OPTIONS.map((o) => (
          <label key={o.value} className="radio">
            <input type="radio" name="margin-type" value={o.value} checked={(p.changeType ?? "permanent") === o.value} onChange={() => set("changeType", o.value)} />
            {o.label}
          </label>
        ))}
      </fieldset>
      {p.changeType === "temporary" ? (
        <div className="form-field">
          <label className="label" htmlFor="margin-expiry">
            Approved until
          </label>
          <input id="margin-expiry" type="date" value={(p.expiry ?? "").slice(0, 10)} onChange={(e) => set("expiry", e.target.value || undefined)} />
          {/* A date field cannot show a time, so an end date recorded with one is said in full. */}
          {p.expiry && p.expiry.length > 10 ? <p className="muted">{`Recorded now: ${p.expiry}`}</p> : null}
        </div>
      ) : null}

      <table className="datasheet">
        <thead>
          <tr>
            <th scope="col" className="label">
              Field
            </th>
            <th scope="col" className="label">
              Register
            </th>
            <th scope="col" className="label">
              Proposed
            </th>
            <th scope="col" className="label">
              Unit
            </th>
          </tr>
        </thead>
        <tbody>
          {fields.map((f) => {
            const [name, unit] = splitLabel(f.label);
            const now = eq?.current[f.key];
            const typed = p[f.key] ?? "";
            const changed = typed.trim() !== "" && now !== undefined && Number.parseFloat(typed) !== lead(now);
            const warning = magnitudeWarning(f.key, p[f.key], now);
            const help = (f.key === "shutoffHeadM" && now && shutoffHeadHelper(eq!.current)) || undefined;
            const hint = needed.includes(f.key) ? NEEDED_TEXT[f.key] : undefined;
            const describedBy = [`margin-${f.key}-now`, warning && `margin-${f.key}-warn`, (help || hint) && `margin-${f.key}-help`].filter(Boolean).join(" ");
            return (
              <tr key={f.key} className={needed.includes(f.key) ? "row-needed" : undefined}>
                <th scope="row">
                  <label htmlFor={`margin-${f.key}`}>{name}</label>
                </th>
                <td className="num" id={`margin-${f.key}-now`} data-label="Register">
                  {now ? changed ? <s>{now}</s> : now : <span className="muted">not recorded</span>}
                </td>
                <td>
                  <input
                    id={`margin-${f.key}`}
                    className="num"
                    inputMode="decimal"
                    value={typed}
                    placeholder="unchanged"
                    aria-invalid={warning ? true : undefined}
                    aria-describedby={describedBy}
                    onChange={(e) => set(f.key, e.target.value)}
                  />
                  {warning ? (
                    <p id={`margin-${f.key}-warn`} className="field-warn">
                      {warning}
                    </p>
                  ) : null}
                  {help || hint ? (
                    <p id={`margin-${f.key}-help`} className="muted">
                      {[hint, help].filter(Boolean).join(" ")}
                    </p>
                  ) : null}
                </td>
                <td className="num unit">{unit}</td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {eq && CLOSABLE_KINDS.includes(eq.kind) ? (
        <div className="form-field">
          <label className="label" htmlFor="margin-canBeBlockedIn">
            Can be closed in at both ends while full of liquid
          </label>
          <select id="margin-canBeBlockedIn" value={p["canBeBlockedIn"] ?? ""} onChange={(e) => set("canBeBlockedIn", e.target.value || undefined)}>
            {BLOCKABLE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          {eq.current["canBeBlockedIn"] ? <p className="muted">{`Recorded now: ${eq.current["canBeBlockedIn"]}`}</p> : null}
        </div>
      ) : null}

      <div className="form-field">
        <label className="label" htmlFor="margin-description">
          Description (optional)
        </label>
        <input id="margin-description" value={p.description ?? ""} placeholder="What is changing and why" onChange={(e) => set("description", e.target.value)} />
      </div>

      {error ? (
        <Banner tone="warning" title="Not saved" alert>
          <p>{error}</p>
          <p>Your entries are still here: correct them and save again.</p>
        </Banner>
      ) : null}
      <div className="panel-actions">
        <Button kind="primary" type="submit" busy={saving} disabled={equipment.length === 0}>
          Save and check
        </Button>
        {onCancel ? (
          <Button kind="text" type="button" onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
      </div>
      <p className="muted">Leave a field blank to keep its design value. The check runs the moment you save.</p>
    </form>
  );
}
