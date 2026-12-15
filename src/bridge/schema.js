import { z } from "zod";
import { githubTarget } from "../github-links.js";
import { handoffText, key, resourceSchema } from "../handoff.js";
import { shareable } from "../git-scope.js";

const id = z.number().int().positive().safe();
const login = z.string().regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/);
export const repoSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/)
  .refine(repo => ![".", ".."].includes(repo.split("/")[1]) && login.safeParse(repo.split("/")[0]).success);
const target = z.object({ kind: z.enum(["issue", "pull"]), number: id }).strict();
const path = resourceSchema.shape.path.refine(shareable);
const paths = z.array(path).max(100);
const resources = z.array(z.object({ kind: resourceSchema.shape.kind, path }).strict()).min(1).max(100);
const evidence = z.array(z.string().max(1000).refine(url => Boolean(githubTarget(url)))).max(20);
const agent = z.string().trim().min(1).max(32);
export const commitSha = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);
const sha = commitSha.nullable();
const destination = { repo: repoSchema, target };
const content = {
  ...destination, request_key: key, task: z.string().trim().min(1).max(200),
  status: z.enum(["done", "blocked", "cancelled"]), result: handoffText.result,
};
const next = login.nullable();
const { remaining_work, blocked_points } = handoffText;
export const markerSchema = z.object({
  ...content, v: z.literal(1), from: login, agent: agent.nullable(), next, remaining_work, blocked_points,
  files: z.object({ paths, truncated: z.boolean() }).strict(), evidence,
  git: z.object({ branch: z.string().min(1).max(128).refine(shareable).nullable(), head_sha: sha, base_sha: sha }).strict(),
  previous_handoff_id: id.nullable(), created_at: z.string().datetime({ offset: true }),
}).strict();

export const schemas = {
  handoff_push: z.object({
    ...content, handoff: z.object({ next, remaining_work, blocked_points, evidence: evidence.default([]) }).strict(),
    tests: z.array(z.string().trim().min(1).max(1000)).max(10).default([]), paths: paths.optional(),
    agent: agent.optional(), previous_handoff_id: id.optional(), notify_slack: z.boolean().default(false),
    retry_slack: z.boolean().default(false),
    dry_run: z.boolean().default(true), preview_id: z.string().regex(/^[a-f0-9]{32}$/).optional(),
  }).strict(),
  handoff_pull: z.object({
    ...destination, from: login.optional(), since: z.string().datetime({ offset: true }).optional(),
    request_key: key.optional(), claim: z.boolean().optional(), paths: resources.optional(), announce: z.boolean().default(false),
  }).strict(),
  check_scope_overlap: z.object({ repo: repoSchema, paths: resources, exclude_request_key: key.optional() }).strict(),
};
