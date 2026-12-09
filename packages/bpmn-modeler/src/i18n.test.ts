import { describe, it, expect } from "vitest";
import { bpmnT } from "./i18n";

describe("@atlas/bpmn-modeler i18n", () => {
  it("resolves English and Spanish toolbar and statusbar labels", () => {
    expect(bpmnT("statusbar.ready", "en")).toBe("Ready");
    expect(bpmnT("statusbar.ready", "es")).toBe("Listo");
    expect(bpmnT("statusbar.noSelection", "en")).toBe("No selection");
    expect(bpmnT("statusbar.noSelection", "es")).toBe("Sin selección");
    expect(bpmnT("toolbar.new", "en")).toBe("New diagram button");
    expect(bpmnT("toolbar.new", "es")).toBe("botón Nuevo");
  });
});
