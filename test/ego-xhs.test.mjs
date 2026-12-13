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

test("HTTP metadata matches only the actual same-host HTTPS request, with its own parameters", () => {
  const legacy = "http://media.xhscdn.com/fixture.mp4?source=metadata";
  const played = masterUrl + "?source=playback&quality=hd";
  const other = "https://other.xhscdn.com/fixture.mp4";
  const item = note([{ ...mp4, masterUrl: legacy }]);
  for (const requests of [[played], [played, other], [other, played]]) {
    const result = playbackStreams(item, dimensions, requests);
    assert.deepEqual(result.map(s => [s.type, s.url]), [["video+audio", played]]);
  }
  for (const requests of [[], [legacy], [other], [played.replace("fixture", "wrong")]]) {
    assert.deepEqual(playbackStreams(item, dimensions, requests), []);
  }
  assert.deepEqual(playbackStreams(item, { ...dimensions, height: 1280 }, [played]), []);
});

test("split HTTP metadata keeps the recorded HTTPS video and one matching HTTPS audio", () => {
  const legacy = "http://media.xhscdn.com/fixture.m4s";
  const video = "https://media.xhscdn.com/fixture.m4s?source=video";
  const audio = "https://media.xhscdn.com/fixture.m4a?source=audio";
  const split = { ...mp4, format: "fmp4", masterUrl: legacy, audioChannels: 0 };
  const item = note([split], "http://media.xhscdn.com/fixture.m4a");
  const results = playbackStreams(item, dimensions, [video, audio]);
  assert.deepEqual(results.map(s => [s.type, s.url]), [["video", video], ["audio", audio]]);
  for (const requests of [[video], [legacy, audio], [video, audio.replace("https:", "http:")]]) {
    assert.deepEqual(playbackStreams(item, dimensions, requests), []);
  }
});

test("reject non-HTTPS playback and invalid CDN hosts, credentials or ports on either side", () => {
  assert.deepEqual(playbackStreams(note([mp4]), dimensions, [masterUrl.replace("https:", "http:")]), []);
  for (const domain of ["https://media.xhscdn.com.invalid", "http://media.xhscdn.com.invalid",
    "http://user@media.xhscdn.com", "http://media.xhscdn.com:8080", "ftp://media.xhscdn.com",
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

test("reload at most once for missing playback requests and keep failure reports private", async t => {
  const output = await mkdtemp(path.join(os.tmpdir(), "ego-playback-"));
  t.after(() => rmdir(output));
  const cases = [
    [mp4, [], /媒体请求/, 1],
    [{ ...mp4, width: 720 }, [masterUrl], /分辨率/, 0],
    [mp4, [masterUrl + ".other"], /视频地址/, 1],
    [{ ...mp4, format: "fmp4", audioChannels: 0 }, [masterUrl], /唯一音轨/, 0],
  ];
  for (const [stream, requests, expected, count] of cases) {
    let reloads = 0;
    const page = {
      cdp() {}, url: () => url, waitForFunction() {},
      async reload() { assert.equal(++reloads, 1); },
      async evaluate(fn, arg) {
        if (arg === id) return note([stream]);
        if (String(fn).includes("loggedIn:")) return { loggedIn: true, ready: true };
        if (String(fn).includes("v.currentTime")) return { ...dimensions, requests };
        return true;
      },
    };
    const result = await runWithEgo({ page, targets: [target], output });
    assert.equal(reloads, count);
    assert.equal(result.summary, null);
    assert.match(result.skipped[0].reason, expected);
    assert.doesNotMatch(result.skipped[0].reason, /https?:|xhscdn/);
  }
});

test("a same-page retry rechecks login, mute, note identity and author before playing again", async t => {
  const output = await mkdtemp(path.join(os.tmpdir(), "ego-retry-"));
  t.after(() => rmdir(output));
  const current = { ...target, url: url + "?source=example" };
  for (const change of ["login", "mute", "id", "author"]) {
    let reloads = 0, plays = 0;
    const page = {
      cdp() {}, url: () => current.url, waitForFunction() {},
      async reload() { assert.equal(++reloads, 1); },
      async evaluate(fn, arg) {
        if (arg === id) {
          const item = note([mp4]);
          if (reloads && change === "id") item.noteId = "b".repeat(24);
          if (reloads && change === "author") item.user.nickname = "other";
          return item;
        }
        if (String(fn).includes("loggedIn:")) {
          return { loggedIn: !(reloads && change === "login"), ready: true };
        }
        if (String(fn).includes("v.currentTime")) {
          plays++;
          return { ...dimensions, requests: ["https://fe-platform.xhscdn.com/page.js"] };
        }
        return !(reloads && change === "mute");
      },
    };
    const result = await runWithEgo({ page, targets: [current], output });
    assert.equal(result.summary, null);
    assert.equal(reloads, 1);
    assert.equal(plays, 1);
    if (change === "login") assert.match(result.needsUser, /登录/);
    else if (change === "mute") assert.match(result.needsUser, /静音/);
    else assert.match(result.skipped[0].reason, /ID|作者/);
  }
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
