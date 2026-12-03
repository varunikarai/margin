/**
 * Issue context panel: on every work item in the MOC project without any setup,
 * on the right of the work item. Same Margin view, arithmetic folded away.
 */
import React from "react";
import ForgeReconciler from "@forge/react";
import { Margin } from "./margin";

ForgeReconciler.render(
  <React.StrictMode>
    <Margin mode="context" />
  </React.StrictMode>,
);
