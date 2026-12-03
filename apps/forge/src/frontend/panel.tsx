/** Issue panel (added from the work item's Apps menu): the full Margin view, arithmetic open. */
import React from "react";
import ForgeReconciler from "@forge/react";
import { Margin } from "./margin";

ForgeReconciler.render(
  <React.StrictMode>
    <Margin mode="panel" />
  </React.StrictMode>,
);
