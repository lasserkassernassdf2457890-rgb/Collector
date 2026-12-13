import { createHash, randomUUID } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import { copyFile, mkdir, readFile, readdir, realpath, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";

const readJson = async file => JSON.parse((await readFile(file, "utf8")).replace(/^\uFEFF/, ""));
const isChild = (root, file) => {
  const rel = path.relative(root, file);
  return rel !== "" && !path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + path.sep);
};

async function artifact(root, name, ext) {
  if (typeof name !== "string" || /^(?:[\\/]{2}|[a-z]+:\/\/)/i.test(name)) throw Error("Invalid path");
  const input = path.resolve(root, name);
  if (!isChild(root, input)) throw Error("Outside batch");
  const file = await realpath(input);
  if (!isChild(root, file) || path.extname(file).toLowerCase() !== ext) throw Error("Invalid artifact");
  const info = await stat(file);
  if (!info.isFile() || !info.size) throw Error("Empty artifact");
  return file;
}

async function digest(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

function cleanUrl(value) {
  try {
    const url = new URL(value);
    if (/^https?:$/.test(url.protocol)) return url.origin + url.pathname;
  } catch {}
  return "";
}

function cell(value) {
  let s = String(value ?? "").replace(/[\r\n\t]+/g, " ");
  if (/^\s*[=+@-]/.test(s)) s = "'" + s;
  return '"' + s.replaceAll('"', '""') + '"';
}

async function archive({ summary, dest, history }) {
  if (!summary || !dest) throw Error("Use --summary <download-summary.json> --dest <folder> [--history <folder>]");
  const file = await realpath(summary);
  const batch = path.dirname(file);
  const { results } = await readJson(file);
  if (!Array.isArray(results)) throw Error("Invalid download summary");
  await mkdir(dest, { recursive: true });
  const output = await realpath(dest);
  if (batch === output) throw Error("Choose a separate destination");
  const known = new Set(), hashes = new Set(), scanned = new Set();
  let serial = 0;
  async function scan(dir) {
    if (scanned.has(dir) || dir === batch) return;
    scanned.add(dir);
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const name = path.join(dir, entry.name);
      if (entry.isDirectory()) await scan(name);
      if (!entry.isFile() || !/\.mp4$/i.test(entry.name)) continue;
      const match = /^(\d{1,9})_([a-z0-9_-]+)\.mp4$/i.exec(entry.name);
      if (match) {
        if (dir === output) serial = Math.max(serial, Number(match[1]));
        known.add(match[2]);
      }
      hashes.add(await digest(name));
    }
  }
  await scan(output);
  if (history) await scan(await realpath(history));

  const stats = { total: results.length, added: 0, incomplete: 0, duplicateId: 0, duplicateHash: 0, invalid: 0 };
  const rows = [["作品ID", "作者", "标题", "原帖链接", "文件名", "路径", "SHA-256"]];
  for (const row of results) {
    if (row?.status !== "completed") { stats.incomplete++; continue; }
    const id = String(row.videoId ?? "");
    if (!/^[A-Za-z0-9_-]{1,120}$/.test(id)) { stats.invalid++; continue; }
    if (known.has(id)) { stats.duplicateId++; continue; }
    let video, meta, sha;
    try {
      video = await artifact(batch, row.videoFile, ".mp4");
      meta = await readJson(await artifact(batch, row.jsonPath, ".json"));
      if (String(meta.video_id) !== id || (row.bytes && (await stat(video)).size !== row.bytes)) throw Error("Mismatch");
      sha = await digest(video);
    } catch {
      stats.invalid++;
      continue;
    }
    if (hashes.has(sha)) { stats.duplicateHash++; continue; }
    const filename = String(++serial).padStart(2, "0") + "_" + id + ".mp4";
    const target = path.join(output, filename);
    await copyFile(video, target, constants.COPYFILE_EXCL);
    if (await digest(target) !== sha) throw Error("Copy verification failed");
    const author = typeof meta.author === "string" ? meta.author : meta.author?.nickname;
    const url = cleanUrl(meta.canonical_url) || cleanUrl(row.url) || cleanUrl(meta.source_url);
    rows.push([id, author, meta.title || row.title || meta.description, url, filename, target, sha]);
    known.add(id);
    hashes.add(sha);
    stats.added++;
  }
  const csv = path.join(output, "素材来源_" + randomUUID() + ".csv");
  await writeFile(csv, "\uFEFF" + rows.map(r => r.map(cell).join(",")).join("\r\n") + "\r\n", { flag: "wx" });
  console.log(JSON.stringify({ ...stats, csv }));
  if (stats.invalid) process.exitCode = 1;
}

try {
  const string = { type: "string" };
  await archive(parseArgs({ options: { summary: string, dest: string, history: string } }).values);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
