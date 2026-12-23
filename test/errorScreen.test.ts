import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ErrorScreen } from "@/components/ErrorScreen";

describe("error screen", () => {
  it("offers a retry and shows the reference, never the error message", () => {
    const html = renderToStaticMarkup(createElement(ErrorScreen, { error: Object.assign(new Error("secret detail"), { digest: "abc123" }), retry: () => {} }));
    expect(html).toContain('role="alert"');
    expect(html).toContain("Try again");
    expect(html).toContain("abc123");
    expect(html).not.toContain("secret detail");
  });
});
