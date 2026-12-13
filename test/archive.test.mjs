import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../scripts/archive.mjs", import.meta.url));

test("Archive limits artifacts to the batch, deduplicates and strips link queries", async t => {
  const tmp = await mkdtemp(path.join(tmpdir(), "archive-cli-"));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  const work = path.join(tmp, "batch"), dest = path.join(tmp, "out");
  await mkdir(work);
  await mkdir(dest);
  await writeFile(path.join(tmp, "01_old.mp4"), "past");
  await writeFile(path.join(dest, "04_prior.mp4"), "prior");

  const summary = path.join(work, "download-summary.json");
  const args = [cli, "--summary", summary, "--dest", dest, "--history", tmp];
  const results = [];
  async function add(videoId, bytes) {
    const videoFile = results.length + ".mp4", jsonPath = results.length + ".json";
    await writeFile(path.join(work, videoFile), bytes);
    await writeFile(path.join(work, jsonPath), JSON.stringify({
      video_id: videoId, author: { nickname: "creator" }, title: '=title,"quote"',
    }));
    results.push({ status: "completed", videoId, videoFile, jsonPath, url: "https://example.org/p?temp=abc#fragment" });
  }
  await add("old", "other");
  await add("historyMatch", "past");
  await add("prior", "other video");
  await add("new", "first");
  await add("new", "changed");
  await add("other", "first");
  results.push({ status: "failed" });
  await writeFile(summary, JSON.stringify({ results }));
  const r = spawnSync(process.execPath, args, { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const { csv, ...counts } = JSON.parse(r.stdout);
  assert.deepEqual(counts, { total: 7, added: 1, incomplete: 1, duplicateId: 3, duplicateHash: 2, invalid: 0 });
  const sheet = await readFile(csv, "utf8");
  assert.match(sheet, /https:\/\/example\.org\/p"/);
  assert.doesNotMatch(sheet, /temp=abc|fragment/);
  assert.match(sheet, /"'=title,""quote"""/);
  assert.equal(await readFile(path.join(dest, "05_new.mp4"), "utf8"), "first");

  results.push({ ...results[0], videoId: "bad", videoFile: "../01_old.mp4" });
  results.push({ ...results[0], videoId: "badmeta", jsonPath: "../download-summary.json" });
  await writeFile(summary, JSON.stringify({ results }));
  const rerun = spawnSync(process.execPath, args, { encoding: "utf8" });
  assert.equal(rerun.status, 1);
  const stats = JSON.parse(rerun.stdout);
  assert.equal(stats.invalid, 2);
  assert.equal(stats.added, 0);
  assert.notEqual(stats.csv, csv);
});
