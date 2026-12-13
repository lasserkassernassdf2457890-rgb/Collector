import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rmdir } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { muteEgoPage, playbackStreams, runWithEgo } from "../scripts/ego-xhs.mjs";

const id = "a".repeat(24);
const url = "https://www.xiaohongshu.com/explore/" + id;
const target = { id, url, author: "sample" };
const dimensions = { width: 1080, height: 1920 };
const masterUrl = "https://media.xhscdn.com/fixture.mp4";
const mp4 = { ...dimensions, masterUrl, format: "mp4", audioChannels: 2 };
const note = (streams, mediaV2) => ({
  noteId: id, user: { nickname: target.author },
  video: { media: { stream: { example: streams } }, mediaV2 },
});

test("select only the matching playback file, never other feed media", () => {
  const active = "https://edge.xhscdn.com/fixture.mp4?example=1";
  const other = "https://media.xhscdn.com/unrelated.mp4";
  const item = note([mp4]);
  const selected = playbackStreams(item, dimensions, [other, active]);
  assert.equal(selected.length, 1);
  assert.equal(selected[0].url, active);
  assert.equal(selected[0].type, "video+audio");
  assert.deepEqual(playbackStreams(item, dimensions, [other]), []);
  assert.deepEqual(playbackStreams(item, { width: 720, height: 1280 }, [active]), []);
});

test("reject foreign and non-HTTPS playback URLs", () => {
  for (const domain of ["http://media.xhscdn.com", "https://media.xhscdn.com.invalid",
    "https://notxhscdn.com", "https://media.xhscdn.com:8443"]) {
    const invalid = domain + "/fixture.mp4";
    assert.deepEqual(playbackStreams(note([mp4]), dimensions, [invalid]), []);
    assert.deepEqual(playbackStreams(note([{ ...mp4, masterUrl: invalid }]), dimensions, [masterUrl]), []);
  }
});

test("a split stream needs exactly one bound audio track", () => {
  const video = "https://media.xhscdn.com/fixture.m4s";
  const audio = "https://media.xhscdn.com/fixture.m4a";
  const second = "https://media.xhscdn.com/second.m4a";
  const split = { ...mp4, format: "fmp4", masterUrl: video, audioChannels: 0 };
  assert.deepEqual(playbackStreams(note([split], audio), dimensions, [video, second]), []);
  assert.deepEqual(playbackStreams(note([split], [audio, second]), dimensions, [video, audio, second]), []);
  const outputs = playbackStreams(note([split], audio), dimensions, [video, audio]);
  assert.deepEqual(outputs.map(s => [s.type, s.url]), [["video", video], ["audio", audio]]);
});

test("invalid targets and historical IDs do not access the browser", async () => {
  const targets = [target, { ...target, url: "https://example.invalid/explore/" + id },
    { ...target, url: url + "a" }, { ...target, author: "" }];
  const result = await runWithEgo({ targets, output: os.tmpdir(), historyIds: [id] });
  assert.equal(result.skipped.length, targets.length);
  assert.equal(result.summary, null);
});

test("muting must be confirmed before navigation", async () => {
  await assert.rejects(muteEgoPage({ cdp() {}, evaluate: () => false }), /静音/);
});

test("stop on a login prompt before navigating to the next item", async t => {
  const output = await mkdtemp(path.join(os.tmpdir(), "ego-fixture-"));
  t.after(() => rmdir(output));
  let navigations = 0;
  const page = {
    cdp() {}, url: () => "about:blank", goto() { navigations++; },
    waitForFunction() {},
    evaluate: fn => String(fn).includes("loggedIn:") ? { loggedIn: false, blocked: true } : true,
  };
  const result = await runWithEgo({ page, targets: [target, target,
    { ...target, id: "b".repeat(24), url: url.replace(id, "b".repeat(24)) }], output });
  assert.equal(navigations, 1);
  assert.equal(result.summary, null);
  assert.equal(result.skipped.length, 1);
  assert.match(result.needsUser, /登录/);
});
