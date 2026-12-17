import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { basename, join } from "node:path";
import { readGit, inspectWorktree } from "./git-scope.js";
import { originRepo } from "./bridge/git.js";

const limit = 128 * 1024;
const clean = text => text.replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu, "").trim();

// WORKLOG is append-only. Read a bounded tail, never follow a link out of the folder.
async function readLog(root) {
  const file = join(root, "WORKLOG.md");
  let handle;
  try {
    const info = await lstat(file);
    if (!info.isFile() || info.isSymbolicLink()) return { state: "unreadable" };
    handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
    const stat = await handle.stat();
    if (!stat.isFile() || stat.ino !== info.ino || stat.dev !== info.dev) return { state: "unreadable" };
    const buf = Buffer.alloc(Math.min(stat.size, limit));
    const { bytesRead } = await handle.read(buf, 0, buf.length, stat.size - buf.length);
    const text = buf.toString("utf8", 0, bytesRead).replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
    const lines = text.split("\n");
    if (stat.size > limit) lines.shift();
    const items = [];
    let fence;
    for (const line of lines) {
      const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
      if (marker && !fence) fence = marker;
      else if (marker && fence && marker.startsWith(fence)) fence = undefined;
      else if (!fence && /^##\s+\S/.test(line)) items.push({title:clean(line.slice(2)).slice(0,240),body:""});
      else if (!fence && items.length && items.at(-1).body.length < 3000) items.at(-1).body += line + "\n";
    }
    if (!items.length && text.trim()) items.push({title:"WORKLOG.md",body:text.slice(-3000)});
    return { state: items.length ? "ready" : "empty", items:items.slice(-5).reverse().map(({title,body})=>({
      title, body:clean(body).replace(/\*\*/g,"").slice(0,3000),
    })) };
  } catch (e) { return { state:e.code === "ENOENT" ? "missing" : "unreadable" }; }
  finally { await handle?.close(); }
}

async function readRepo(root) {
  try {
    await lstat(join(root,".git"));
    const state = await readGit(root, inspectWorktree);
    const subject = state.head_sha && await readGit(root, git =>
      git("log","-1","--no-show-signature","--format=%s",state.head_sha,"--")).catch(()=>null);
    return {
      state:"ready", repo:await originRepo(root), branch:state.branch, sha:state.head_sha?.slice(0,8),
      subject:subject && clean(subject).slice(0,200), count:state.dirty.length, paths:state.dirty.slice(0,20),
    };
  } catch (e) { return { state:e.code === "ENOENT" ? "missing" : "unavailable" }; }
}

export async function folderSummary(root) {
  const name = basename(root);
  try {
    if (await realpath(root) !== root || !(await lstat(root)).isDirectory()) return {name, unavailable:true};
    const [git, log] = await Promise.all([readRepo(root),readLog(root)]);
    return { name, git, log };
  } catch { return {name, unavailable:true}; }
}
