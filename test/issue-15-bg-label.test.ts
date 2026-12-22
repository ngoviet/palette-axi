import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { field, run } from "./helpers.js";

// issue #15: nhãn chữ trên nền trạng thái (`--on-danger: #ffffff`…) làm `inferBg` loại nhầm màu trắng
// chung với `--paper` ⇒ đoán sai trang sáng thành tối. Nhãn không nói gì về nền trang; chỉ nền trạng thái
// thật (`ok-bg`, `danger-bg`…) mới không được chọn làm nền trang.

const tmp = mkdtempSync(join(tmpdir(), "palette-issue15-"));
function css(name: string, body: string): string {
  const f = join(tmp, name);
  writeFileSync(f, body);
  return f;
}

/** Bảng màu trong việc, thêm đúng một dòng nhãn ở cuối khối `:root`. */
const withLabel = (label: string): string =>
  css(
    `label-${label}.css`,
    `:root {
  --paper: #ffffff;
  --ink: #1b2026;
  --muted: #5a6470;
  --brand: #1d5fbf;
  --danger: #b42318;
  ${label}: #ffffff;
}
`,
  );

const lightInferred = (out: string): void => {
  expect(field(out, "bg")).toMatch(/^#ffffff .*light, inferred/);
};

describe("issue #15: on-X / X-foreground labels do not flip the page background", () => {
  it("1. --on-danger: #ffffff keeps bg #ffffff, light, 0 issues", () => {
    const r = run(["analyze", withLabel("--on-danger")]);
    expect(r.code).toBe(0);
    lightInferred(r.out);
    expect(field(r.out, "issues")).toBe("0 issues found");
  });

  it("2. every label name from the issue keeps bg #ffffff, light, 0 issues", () => {
    for (const label of ["--on-error", "--on-success", "--on-warning", "--on-info", "--on-ok", "--danger-foreground", "--destructive-foreground"]) {
      const r = run(["analyze", withLabel(label)]);
      expect(r.code, label).toBe(0);
      lightInferred(r.out);
      expect(field(r.out, "issues"), label).toBe("0 issues found");
    }
  });

  it("3. bg token named --bg, --background or --canvas behaves the same with a label", () => {
    for (const bgToken of ["--bg", "--background", "--canvas"]) {
      const f = css(
        `bgname-${bgToken.slice(2)}.css`,
        `:root {
  ${bgToken}: #ffffff;
  --ink: #1b2026;
  --on-danger: #ffffff;
}
`,
      );
      const r = run(["analyze", f]);
      expect(r.code, bgToken).toBe(0);
      lightInferred(r.out);
      expect(field(r.out, "issues"), bgToken).toBe("0 issues found");
    }
  });

  it("4. minimal set --paper/--ink/--on-danger: bg #ffffff, light, no 3-bg issue", () => {
    const f = css(
      "minimal.css",
      `:root {
  --paper: #ffffff;
  --ink: #1b2026;
  --on-danger: #ffffff;
}
`,
    );
    const r = run(["analyze", f]);
    lightInferred(r.out);
    expect(r.out).not.toContain("3-bg");
  });

  it("5. no bg token: ink + on-danger + two background: #ffffff rules still give bg #ffffff, light", () => {
    const f = css(
      "no-bg-token.css",
      `:root {
  --ink: #1b2026;
  --on-danger: #ffffff;
}
.a { background: #ffffff; }
.b { background: #ffffff; }
`,
    );
    const r = run(["analyze", f]);
    lightInferred(r.out);
  });

  it("6. a real status surface (--ok-bg, --danger-bg) is still never the page background", () => {
    // --ok-bg / --danger-bg là token duy nhất mang mã đó ⇒ vẫn thua một trung tính thật, như hiện nay.
    const withInk = run(["analyze", css("ok-bg.css", ":root { --ink: #1b2026; --ok-bg: #d1fae5; }")]);
    expect(field(withInk.out, "bg")).toMatch(/^#1b2026 /);
    const withPaper = run(["analyze", css("danger-bg.css", ":root { --paper: #ffffff; --danger-bg: #fee2e2; }")]);
    lightInferred(withPaper.out);
  });

  it("7. --bg flag still wins over everything", () => {
    const r = run(["analyze", withLabel("--on-danger"), "--bg", "#0a1122"]);
    expect(field(r.out, "bg")).toMatch(/^#0a1122 .*dark, from --bg/);
  });
});

describe("issue #15: hard cases around background inference", () => {
  it("empty file: 0 colors found, no crash", () => {
    const r = run(["analyze", css("empty.css", "")]);
    expect(r.code).toBe(0);
    expect(field(r.out, "colors")).toMatch(/^0 colors found/);
  });

  it("duplicate label tokens and alternating light/dark labels keep bg #ffffff", () => {
    const f = css(
      "alternating.css",
      `:root {
  --paper: #ffffff;
  --on-danger: #ffffff;
  --on-danger: #ffffff;
  --ink: #1b2026;
  --on-warning: #1b2026;
}
`,
    );
    const r = run(["analyze", f]);
    lightInferred(r.out);
  });

  it("a dark label token does not steal the bg from --paper", () => {
    const f = css("dark-label.css", ":root { --paper: #ffffff; --ink: #1b2026; --on-warning: #1b2026; }");
    const r = run(["analyze", f]);
    lightInferred(r.out);
  });

  it("an unparseable color mid-file is skipped, bg inference unaffected", () => {
    const f = css("bad-color.css", ":root { --paper: #ffffff; --x: #12g456; --ink: #1b2026; --on-danger: #ffffff; }");
    const r = run(["analyze", f]);
    lightInferred(r.out);
  });

  it("two runs on the same file agree (deterministic inference)", () => {
    const f = withLabel("--on-danger");
    expect(field(run(["analyze", f]).out, "bg")).toBe(field(run(["analyze", f]).out, "bg"));
  });

  it("large palette: 40 alternating white-label / dark-ink tokens still infer #ffffff", () => {
    const lines = ["  --paper: #ffffff;", "  --ink: #1b2026;"];
    for (let i = 0; i < 40; i++) lines.push(i % 2 ? "  --on-danger: #ffffff;" : "  --on-info: #1b2026;");
    const r = run(["analyze", css("large.css", `:root {\n${lines.join("\n")}\n}\n`)]);
    lightInferred(r.out);
  });
});