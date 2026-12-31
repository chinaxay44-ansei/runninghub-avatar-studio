import {
  sqliteTable,
  text,
  integer,
  uniqueIndex,
  index,
} from "drizzle-orm/sqlite-core";
export const sessions = sqliteTable("sessions", {
  id: text().primaryKey(),
  name: text().notNull(),
  expires: integer().notNull(),
});
export const attempts = sqliteTable("attempts", {
  id: text().primaryKey(),
  count: integer().notNull(),
  expires: integer().notNull(),
});
export const media = sqliteTable("media", {
  id: text().primaryKey(),
  owner: text().notNull(),
  kind: text().notNull(),
  path: text().notNull(),
  source: text(),
  expires: integer().notNull(),
});
export const jobs = sqliteTable(
  "jobs",
  {
    id: text().primaryKey(),
    owner: text().notNull(),
    title: text().notNull(),
    created: integer().notNull(),
    checked: integer().notNull(),
    finished: integer(),
    task: text(),
    // NULL = no outstanding cancellation, 0 = waiting for a task ID,
    // positive = the timestamp of the single caller contacting RunningHub.
    cancelClaim: integer(),
    status: text().notNull(),
    message: text(),
    url: text(),
    model: text().notNull(),
    workflow: text({ enum: ["general", "quick", "sensenova"] }),
    aspectRatio: text(),
    folder: text(),
    callback: text(),
    archived: integer(),
    retry: integer(),
    imageKey: text(),
    audioKey: text(),
    videoDeleted: integer().notNull().default(0),
  },
  (t) => [
    index("by_owner").on(t.owner, t.created),
    index("by_folder").on(t.folder),
  ],
);

export const folders = sqliteTable(
  "folders",
  {
    id: text().primaryKey(),
    owner: text().notNull(),
    name: text().notNull(),
    shared: integer().notNull().default(0),
    parent: text().notNull().default(""),
    created: integer().notNull(),
  },
  (t) => [
    uniqueIndex("sibling_name").on(t.owner, t.parent, t.name),
    index("folder_parent").on(t.parent),
  ],
);
export const objects = sqliteTable(
  "objects",
  {
    key: text().primaryKey(),
    expires: integer().notNull(),
  },
  (t) => [index("expiry").on(t.expires)],
);

export const layouts = sqliteTable("layouts", {
  owner: text().primaryKey(),
  data: text().notNull(),
});

// Removing a colleague's live task or file only changes the viewer's board.
export const hiddenAssets = sqliteTable(
  "hiddenAssets",
  {
    viewer: text().notNull(),
    job: text().notNull(),
    expires: integer().notNull(),
  },
  (t) => [
    uniqueIndex("hidden_viewer_job").on(t.viewer, t.job),
    index("hidden_expiry").on(t.expires),
  ],
);

// The creator's name follows the file. A colleague can override it on their
// own board without modifying the creator's original or the R2 object.
export const assetNames = sqliteTable(
  "assetNames",
  {
    job: text().notNull(),
    viewer: text().notNull(),
    name: text().notNull(),
    expires: integer().notNull(),
  },
  (t) => [
    uniqueIndex("asset_name_job_viewer").on(t.job, t.viewer),
    index("asset_name_expiry").on(t.expires),
  ],
);

export const recipes = sqliteTable(
  "recipes",
  {
    id: text().primaryKey(),
    prompt: text().notNull(),
    fast: integer().notNull(),
    imageSource: text(),
    audioSource: text(),
    expires: integer().notNull(),
  },
  (t) => [index("recipe_expiry").on(t.expires)],
);
