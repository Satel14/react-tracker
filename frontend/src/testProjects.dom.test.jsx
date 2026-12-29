import { getConfig } from "@testing-library/react";

describe("dom test project", () => {
  it("runs with a DOM and loads the jest-dom matchers", () => {
    expect(typeof document).toBe("object");
    expect(typeof expect(document.body).toBeInTheDocument).toBe("function");
  });

  it("waits longer than the defaults, which a busy machine outlasts", ({ task }) => {
    expect(task.timeout).toBeGreaterThanOrEqual(30000);
    // Vitest has no public way to ask for the hook limit.
    expect(globalThis.__vitest_worker__.config.hookTimeout).toBeGreaterThanOrEqual(30000);
    expect(getConfig().asyncUtilTimeout).toBeGreaterThanOrEqual(10000);
  });
});
