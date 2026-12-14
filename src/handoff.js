import { z } from "zod";

export const key = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
export const handoffText = {
  result: z.string().trim().min(1).max(4000),
  remaining_work: z.string().max(4000),
  blocked_points: z.string().max(2000),
};

export const resourceSchema = z.object({
  repo_id: z.string().regex(/^[A-Za-z0-9_.-]{1,80}$/),
  kind: z.enum(["file", "dir"]),
  path: z.string().min(1).max(500).refine((p) => p.trim().length > 0 && !p.includes("\\") && !/[:*?\[\]{}\x00-\x1f]/.test(p)
    && p.split("/").every((s) => s && s !== "." && s !== ".."), "상대 POSIX 경로가 필요합니다."),
}).strict();

export const overlaps = (a, b) => a.repo_id === b.repo_id && (a.path === b.path
  || (a.kind === "dir" && b.path.startsWith(`${a.path}/`)) || (b.kind === "dir" && a.path.startsWith(`${b.path}/`)));
