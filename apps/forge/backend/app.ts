import { getAppContext } from "@forge/api";

/** This app's id (the uuid in ari:cloud:ecosystem::app/<uuid>), or undefined outside a Forge invocation. */
export function appId(): string | undefined {
  try {
    return getAppContext().appAri.toString().split("/").pop();
  } catch {
    return undefined;
  }
}
