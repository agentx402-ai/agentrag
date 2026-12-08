// The funding instructions move real money, so two ways of getting them wrong are pinned here.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const DOCS = ["README.md", "cli/README.md", "plugin/agentrag/skills/agentrag/SKILL.md"];

const read = (path: string) =>
  readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), "utf8");

describe.each(DOCS)("funding instructions in %s", (path) => {
  const text = read(path);

  it("stop when the account key variable is unset", () => {
    // An empty AGENTKV_ACCOUNT_KEY makes agentkv fall back to its own stored account
    // and fund that one instead.
    expect(text).toContain('AGENTKV_ACCOUNT_KEY="${AGENTRAG_ACCOUNT_KEY:?');
    expect(text).not.toContain('AGENTKV_ACCOUNT_KEY="$AGENTRAG_ACCOUNT_KEY"');
  });

  it("say that a newly printed key is not saved and must be set as the payer", () => {
    const flat = text.replace(/\s+/g, " ");
    expect(flat).toMatch(/wallet new.{0,120}saves nothing.{0,120}AGENTKV_PAYER_KEY/);
  });
});
