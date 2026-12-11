import { z } from "zod";

export const MAX_MESSAGE_CHARS = 2000;
export const MAX_TITLE_CHARS = 200;
export const MAX_FIELD_CHARS = 4000;
export const MAX_PROPOSALS_PER_DAY = 20;
export const STATUSES = ["pending", "approved", "rejected"];

const name = z.string().trim().min(1).max(40);

export const proposalSchema = z.object({
  title: z.string().trim().min(1).max(MAX_TITLE_CHARS),
  decision: z.string().trim().min(1).max(MAX_FIELD_CHARS),
  reason: z.string().trim().max(MAX_FIELD_CHARS).optional(),
  owner: z.string().trim().max(80).optional(),
});

export const messageSchema = z.object({
  text: z.string().trim().min(1).max(MAX_MESSAGE_CHARS),
});

export const humanMessageSchema = messageSchema.extend({ author: name });

export const statusChangeSchema = z.object({
  status: z.enum(["approved", "rejected"]),
  name,
});

export const agentNameSchema = name;
