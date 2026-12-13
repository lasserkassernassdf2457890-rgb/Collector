import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";

test("offline help works outside the install directory and matches the two student examples", () => {
  const script = fileURLToPath(new URL("../scripts/usage.mjs", import.meta.url));
  const answer = spawnSync(process.execPath, [script], { cwd: tmpdir(), encoding: "utf8" });
  assert.equal(answer.status, 0, answer.stderr);
  const guide = answer.stdout.trim().replaceAll("\r\n", "\n");
  const commands = guide.split("\n").filter(line => line.startsWith("$collector "));
  assert.equal(commands.length, 2);
  assert.ok(commands[0].includes("【关键词】"));
  assert.ok(commands[1].includes("【分组名】"));
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  assert.ok(readme.replaceAll("\r\n", "\n").includes(guide));
});

test("Collector identity matches the installation and invocation examples", () => {
  const read = name => readFileSync(new URL("../" + name, import.meta.url), "utf8");
  assert.match(read("SKILL.md"), /^name: collector$/m);
  assert.match(read("agents/openai.yaml"), /display_name: "Collector"/);
  assert.ok(read("agents/openai.yaml").includes('default_prompt: "$collector '));
  assert.equal(JSON.parse(read("package.json")).name, "collector");
  assert.ok(read("references/install.md").includes("--path . --name collector"));
  assert.ok(read("README.md").includes("https://github.com/lasserkassernassdf2457890-rgb/Collector "));
});
