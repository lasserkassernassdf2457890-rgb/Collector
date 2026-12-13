// The caller owns the Ego tab. Never export storage state, cookies or page URLs.
import path from "node:path";
import { mkdir, readdir } from "node:fs/promises";
import { XiaohongshuParser } from "./platforms/xiaohongshu.js";
import { parseArgs } from "./cli/options.js";
import { Semaphore } from "./utils/semaphore.js";
import { StateStore } from "./utils/state-store.js";
import { runDownloadPhase } from "./pipeline/download-phase.js";
import { finalizeWithoutTranscription } from "./pipeline/transcribe-phase.js";
import { downloadMedia } from "./media/downloader.js";
import { sanitizeStreamForOutput, writeBatchSummary } from "./output/writer.js";

const origin = "https://www.xiaohongshu.com";
const referer = origin + "/";
const parser = new XiaohongshuParser();
const noteUrl = id => origin + "/explore/" + id;

function validPage(value, id) {
  try {
    const url = new URL(value);
    return url.origin === origin && !url.username && !url.password &&
      url.pathname === "/explore/" + id;
  } catch { return false; }
}

function mediaUrl(value, { metadata = false } = {}) {
  try {
    const url = new URL(value);
    if ((url.protocol === "https:" || (metadata && url.protocol === "http:")) &&
        !url.username && !url.password && !url.port &&
        url.hostname.endsWith(".xhscdn.com") && url.pathname.length > 1) return url;
  } catch { /* Ignore malformed alternatives. */ }
  return null;
}

// Code runs inside the dedicated page, before scripts on subsequent navigations.
function muteDocument() {
  if (window.__egoXhsMuted) return;
  // Long search feeds can fill the default timing buffer before a note opens.
  globalThis.performance?.setResourceTimingBufferSize?.(4000);
  const silence = el => {
    if (!(el instanceof HTMLMediaElement)) return;
    if (!el.muted) el.muted = true;
    if (el.volume) el.volume = 0;
    el.defaultMuted = true;
  };
  for (const type of ["play", "playing", "volumechange", "loadstart", "loadedmetadata"]) {
    document.addEventListener(type, event => silence(event.target), true);
  }
  const scan = () => document.querySelectorAll("audio,video").forEach(silence);
  new MutationObserver(scan).observe(document, { subtree: true, childList: true });
  scan();
  window.__egoXhsMuted = true;
}

const confirmedMute = page => page.evaluate(() => Boolean(window.__egoXhsMuted) &&
  [...document.querySelectorAll("audio,video")].every(el => el.muted && el.volume === 0));

export async function muteEgoPage(page) {
  const source = "(" + muteDocument.toString() + ")()";
  await page.cdp("Page.addScriptToEvaluateOnNewDocument", { source });
  await page.evaluate(source);
  if (!await confirmedMute(page)) throw new Error("无法确认页面静音，已停止。");
}

// Only accept the exact media played by the current post, including when its
// audio is a separate MP4 track. Never select a recommendation by file size.
export function playbackStreams(note, evidence, requests) {
  return matchPlayback(note, evidence, requests).streams;
}

function matchPlayback(note, evidence, requests) {
  const paths = new Map();
  const byHostPath = new Map();
  for (const request of requests) {
    const url = mediaUrl(request);
    if (!url) continue;
    paths.set(url.pathname, request);
    byHostPath.set(url.hostname + url.pathname, request);
  }
  if (!paths.size) return { streams: [], missingRequest: true, reason: "播放器尚无有效的 HTTPS 媒体请求" };
  const streams = [];
  let sameSize = false;
  for (const s of Object.values(note.video?.media?.stream ?? {}).flat()) {
    if (!s || !(s.width > 0 && s.height > 0) ||
        s.width !== evidence.width || s.height !== evidence.height) continue;
    sameSize = true;
    const meta = mediaUrl(s.masterUrl, { metadata: true });
    if (!meta) continue;
    // Legacy HTTP metadata can identify a same-host HTTPS request, never supply
    // a download URL. Keep the existing CDN edge fallback for HTTPS metadata.
    const playbackUrl = byHostPath.get(meta.hostname + meta.pathname) ??
      (meta.protocol === "https:" ? paths.get(meta.pathname) : undefined);
    if (playbackUrl) streams.push({ ...s, playbackUrl });
  }
  if (!sameSize) return { streams: [], reason: "笔记视频信息与播放器分辨率不匹配" };
  if (!streams.length) return { streams: [], missingRequest: true, reason: "笔记视频地址与播放器实际请求不匹配" };
  const candidates = streams.filter(s => s.format === "mp4" && s.audioChannels !== 0)
    .map(s => ({
      url: s.playbackUrl, width: s.width, height: s.height,
      fps: s.fps, bitrate: s.avgBitrate, totalBytes: s.size, source: "ego-playback",
    }));
  const [muxed] = parser._normalizeAvailableStreams(candidates, referer);
  if (muxed) return { streams: [muxed] };
  const video = streams.find(s => s.format === "fmp4" && s.audioChannels === 0);
  if (!video) return { streams: [], reason: "未找到可用的带音轨 MP4 或分离视频轨" };
  const media = typeof note.video?.mediaV2 === "string"
    ? note.video.mediaV2 : JSON.stringify(note.video?.mediaV2 ?? {});
  const audio = [...paths.keys()].filter(key => /\.m4a$/i.test(key) && media.includes(key));
  if (audio.length !== 1) return { streams: [], reason: "无法确认分离视频对应的唯一音轨" };
  return { streams: [
    { type: "video", format: "m4s", url: video.playbackUrl, referer,
      width: video.width, height: video.height, bitrate: video.avgBitrate,
      totalBytes: video.size, source: "ego-playback" },
    { type: "audio", format: "mp4", url: paths.get(audio[0]), referer, source: "ego-playback" },
  ] };
}

async function readPost(page, target, afterReload = false) {
  const { id, url, author } = target;
  if (!await confirmedMute(page)) return { needsUser: "无法确认静音，请检查专用页面。" };
  if (!afterReload && await page.url() !== url) {
    await page.goto(url, { waitUntil: "commit", timeout: 25000 });
  }
  try {
    await page.waitForFunction(() => document.querySelector("#noteContainer video")?.readyState >= 2 ||
      /访问受限|请完成验证|安全验证|已被删除|扫码登录|登录后查看/.test(document.body?.innerText ?? ""),
      undefined, { timeout: 20000 });
  } catch (error) {
    if (!/timeout/i.test(error?.name ?? "")) throw error;
  }
  const pageInfo = await page.evaluate(() => ({
    loggedIn: [...document.querySelectorAll('a[href*="/user/profile/"]')]
      .some(link => link.innerText.trim() === "我"),
    blocked: /访问受限|请完成验证|安全验证|扫码登录|登录后查看/.test(document.body?.innerText ?? ""),
    ready: document.querySelector("#noteContainer video")?.readyState >= 2,
  }));
  if (pageInfo.blocked || !pageInfo.loggedIn) return { needsUser: "请在 Ego 确认登录、访问权限或验证提示。" };
  if (!validPage(await page.url(), id) || !pageInfo.ready) return { reason: "原帖不可用或视频未就绪" };
  if (!await confirmedMute(page)) return { needsUser: "静音失效，已停止。" };
  const note = await parser._extractNoteFromPage(page, id);
  const actual = note?.user?.nickname ?? note?.user?.nick_name;
  if (!note || !parser._noteMatches(note, id) || typeof actual !== "string" ||
      actual.trim() !== author.trim()) return { reason: "笔记 ID 或作者不匹配" };
  const evidence = await page.evaluate(async () => {
    const v = document.querySelector("#noteContainer video");
    if (!v?.muted || v.volume !== 0) return null;
    const start = v.currentTime;
    try {
      if (v.paused) v.play().catch(() => {});
      for (let i = 0; i < 25 && Math.abs(v.currentTime - start) < 0.5; i++)
        await new Promise(resolve => setTimeout(resolve, 100));
      if (!v.muted || v.volume !== 0 || Math.abs(v.currentTime - start) < 0.1) return null;
      return { width: v.videoWidth, height: v.videoHeight, duration: v.duration,
        requests: [...performance.getEntriesByType("resource").map(e => e.name), v.currentSrc]
          .filter(value => /^https:\/\/[\w.-]+\.xhscdn\.com\//i.test(value)) };
    } finally { v.pause(); }
  });
  if (!evidence || !validPage(await page.url(), id)) return { reason: "播放或原帖匹配未确认" };
  const { streams: mediaStreams, reason, missingRequest } = matchPlayback(note, evidence, evidence.requests);
  if (missingRequest && !afterReload && await page.url() === url) {
    // A feed overlay can play from a blob without retaining the media request.
    // Reload the same address once, then repeat every guard before downloading.
    if (!await confirmedMute(page)) return { needsUser: "静音失效，已停止。" };
    await page.reload({ waitUntil: "domcontentloaded", timeout: 20000 });
    return { ...await readPost(page, target, true), reloaded: true };
  }
  if (!mediaStreams.length) return { reason };
  const stamp = Number(note.time ?? note.createTime);
  const date = new Date(stamp < 1e12 ? stamp * 1000 : stamp);
  const info = note.interactInfo ?? {};
  return { parsed: {
    platform: "小红书", sourceUrl: noteUrl(id), canonicalUrl: noteUrl(id), videoId: id,
    author: { nickname: actual }, title: String(note.title || note.displayTitle || ""),
    description: String(note.desc ?? ""), duration: Number.isFinite(evidence.duration) ? evidence.duration : null,
    postTime: Number.isFinite(date.getTime()) ? date.toISOString() : null,
    statistics: { like_count: info.likedCount, collect_count: info.collectedCount,
      comment_count: info.commentCount, share_count: info.shareCount },
    referer, mediaStreams, availableStreams: mediaStreams, mediaAlternatives: [mediaStreams],
    qualityAudit: { selectedQuality: evidence.width + "x" + evidence.height,
      selectionReason: "Matched current Ego playback, note ID, author and dimensions" },
  } };
}

// Preserve quality metadata for the original output writer but never persist
// temporary media addresses, browser credentials or signed note parameters.
class EgoStore extends StateStore {
  update(url, patch) {
    if (patch.parsed) {
      const { mediaAlternatives, mediaStreams, availableStreams, ...rest } = patch.parsed;
      const clean = mediaStreams.map(sanitizeStreamForOutput);
      patch = { ...patch, parsed: { ...rest, mediaStreams: clean, availableStreams: clean } };
    }
    return super.update(url, patch);
  }
}

export async function runWithEgo({ page, targets, output, historyIds = [], ffmpegPath }) {
  if (!path.isAbsolute(output) || !Array.isArray(targets)) throw new Error("请提供批次绝对路径和目标列表。");
  const skipped = [], seen = new Set(historyIds), queue = [];
  for (const row of targets) {
    if (!row || typeof row.id !== "string" || !/^[a-f0-9]{24}$/.test(row.id) ||
        typeof row.url !== "string" || !validPage(row.url, row.id) ||
        typeof row.author !== "string" || !row.author.trim()) {
      skipped.push({ index: queue.length + skipped.length, reason: "缺少作者或原帖链接与 ID 不符" });
    } else if (seen.has(row.id)) {
      skipped.push({ id: row.id, reason: "历史或本批重复" });
    } else {
      seen.add(row.id);
      queue.push(row);
    }
  }
  const reloaded = [];
  const empty = { exitCode: 1, summary: null, skipped, reloaded, needsUser: null };
  if (!queue.length) return empty;
  const args = ["--no-transcribe", "--max-attempts", "1", "--output", output];
  if (ffmpegPath) args.push("--ffmpeg-path", ffmpegPath);
  const options = parseArgs(args);
  await mkdir(output, { recursive: true });
  if ((await readdir(output)).length) throw new Error("请选择新的空批次目录，以免覆盖原有结果。");
  await muteEgoPage(page);
  const prepared = new Map();
  for (const target of queue) {
    let result;
    try { result = await readPost(page, target); }
    catch (error) {
      if (/EGO_|user control/i.test(String(error?.message))) throw new Error("Ego 控制权或页面状态异常，停止本批。");
      if (!/timeout/i.test(error?.name ?? "")) throw new Error("Ego 读取原帖失败，已停止。请检查页面。");
      result = { reason: "原帖加载超时" };
    }
    if (result.reloaded) reloaded.push(target.id);
    if (result.needsUser) return { ...empty, needsUser: result.needsUser };
    if (result.parsed) prepared.set(result.parsed.sourceUrl, result.parsed);
    else skipped.push({ id: target.id, reason: result.reason });
  }
  if (!prepared.size) return empty;
  // A per-call parser avoids changing the default plugin for unrelated tasks.
  class EgoParser extends XiaohongshuParser {
    static platformId = "xiaohongshu";
    async parse(_manager, url) { return prepared.get(url); }
  }
  const urlsWithParsers = [...prepared.keys()].map(url => ({ url, ParserClass: EgoParser }));
  const context = {
    urlsWithParsers, options, store: new EgoStore(output), accessMode: "ego-playback",
    parseSemaphore: new Semaphore(1), downloadSemaphore: new Semaphore(1),
    isStopping: () => false, platforms: [EgoParser], platformWarnings: [],
    deps: { downloadMedia: (parsed, dir, timeout, ffmpeg) =>
      downloadMedia(parsed, dir, timeout, ffmpeg, { requireAudio: true }) },
  };
  const { buildSummary } = await import("./pipeline/run-batch.js");
  await runDownloadPhase(context);
  await finalizeWithoutTranscription(context);
  const summary = await buildSummary(context);
  summary.skipped = skipped;
  await writeBatchSummary(output, summary, { write() {} });
  return { exitCode: summary.completed === summary.total && !skipped.length ? 0 : 1,
    summary, skipped, reloaded, needsUser: null };
}
