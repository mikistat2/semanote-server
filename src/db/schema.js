import { pgTable, uuid, text, timestamp } from "drizzle-orm/pg-core";

export const lectures = pgTable("lectures", {
  id: uuid("id").defaultRandom().primaryKey(),
  title: text("title").notNull().default("Untitled lecture"),
  transcript: text("transcript"),
  summary: text("summary"),
  revisions: text("revisions"),
  // processing | done | failed
  status: text("status", { enum: ["processing", "done", "failed"] })
    .notNull()
    .default("processing"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
