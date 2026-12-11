import { describe, expect, it } from "vitest";
import { reviewHtml } from "../src/build.js";

const config = {
  siteName: "Fresh <Market>",
  confirmHref: "http://localhost:4311/#gate",
  reviewHref: "http://localhost:4311/",
};

describe("the single-file bundle", () => {
  it("is one HTML document with everything inlined: no external script, style, font or frame", async () => {
    const html = await reviewHtml(config);
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain("<ashi-review");
    // Nothing that loads another resource.
    expect(html).not.toMatch(/<script[^>]*\bsrc=/i);
    expect(html).not.toMatch(/<link\b/i);
    expect(html).not.toMatch(/@import\b/);
    expect(html).not.toMatch(/<iframe\b/i);
    // The token defaults are inlined.
    expect(html).toContain("--ashi-agent-ink: #339c63");
    // Exactly the scripts it means to have: the config and the bundle.
    expect([...html.matchAll(/<script\b/gi)]).toHaveLength(2);
    expect([...html.matchAll(/<\/script>/gi)]).toHaveLength(2);
  });

  it("writes the site's config as JSON that can't break out of its script element", async () => {
    const html = await reviewHtml(config);
    const json = /<script type="application\/json" id="ashi-config">([\s\S]*?)<\/script>/.exec(html)![1]!;
    expect(json).not.toContain("<");
    expect(JSON.parse(json)).toEqual(config);
    expect(html).toContain("<title>Changes on Fresh &lt;Market></title>");
  });
});
