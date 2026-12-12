/** Which Custom UI screen each Forge module key renders. */
import { describe, expect, it } from "vitest";
import { routeFor } from "../ui/src/route";

describe("routeFor", () => {
  it("maps each Margin UI module to its screen", () => {
    expect(routeFor("margin-verdict-panel")).toBe("panel");
    expect(routeFor("margin-verdict-context")).toBe("context");
    expect(routeFor("margin-explorer")).toBe("explorer");
    expect(routeFor("margin-register")).toBe("register");
  });

  it("calls any other key unknown", () => {
    expect(routeFor("x")).toBe("unknown");
  });
});
