import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createRequire } from "node:module";
import { Streamdown } from "streamdown";

function render(markdown: string) {
  return renderToStaticMarkup(createElement(Streamdown, { children: markdown, mode: "static" }));
}

describe("patched Markdown parser compatibility", () => {
  it("preserves headings, emphasis and official links", () => {
    const html = render("# 法律研究草稿\n\n**待人工核准**\n\n[官方法源](https://law.moj.gov.tw/)");
    expect(html).toContain("法律研究草稿");
    expect(html).toMatch(/<(?:strong|span)\b[^>]*>待人工核准<\/(?:strong|span)>/);
    expect(html).toContain('href="https://law.moj.gov.tw/"');
  });

  it("parses raw tables without emitting executable script tags or javascript links", () => {
    const html = render('<table><tbody><tr><td>卷證定位</td></tr></tbody></table>\n\n<script>alert(1)</script>\n\n<a href="javascript:alert(1)">不可信連結</a>');
    expect(html).toContain("卷證定位");
    expect(html).not.toMatch(/<script\b/i);
    expect(html).not.toMatch(/href=["']javascript:/i);
  });

  it("retains the KaTeX renderToString API used by the Markdown dependency", () => {
    const require = createRequire(import.meta.url);
    const katex = createRequire(require.resolve("streamdown"))("katex") as {
      renderToString: (text: string, options: { trust: boolean; throwOnError: boolean }) => string;
    };
    const html = katex.renderToString("x^2", { trust: false, throwOnError: true });
    expect(html).toContain("katex");
    expect(html).toContain("<math");
    expect(html).not.toMatch(/<script\b/i);
  });
});
