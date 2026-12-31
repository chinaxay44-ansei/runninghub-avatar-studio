import {
  missingReceipt,
  terminal,
  type BoardLayout,
  type Folder,
  type Job,
} from "./settings";

export const defaultLayout: BoardLayout = { order: [], pins: [] };
export type DemoLayout = BoardLayout & {
  hidden: string[];
  names: Record<string, string>;
};
export const defaultDemo: DemoLayout = {
  ...defaultLayout,
  hidden: [],
  names: {},
};

// The sorted list is shared by all the user's folder and type filters.
// Unknown IDs are new work and stay above the previously sorted items.
export function arrange<T extends { id: string }>(
  items: T[],
  layout: BoardLayout,
  oldest = false,
) {
  const remaining = new Map(items.map((item) => [item.id, item]));
  const take = (ids: string[]) =>
    ids.flatMap((id) => {
      const item = remaining.get(id);
      if (!item) return [];
      remaining.delete(id);
      return [item];
    });
  const pinned = take(layout.pins);
  if (oldest) return [...pinned, ...Array.from(remaining.values()).reverse()];
  const sorted = take(layout.order);
  return [...pinned, ...remaining.values(), ...sorted];
}

export function togglePin(layout: BoardLayout, id: string): BoardLayout {
  return {
    order: layout.order,
    pins: layout.pins.includes(id)
      ? layout.pins.filter((key) => key !== id)
      : [id, ...layout.pins],
  };
}

// Drop at the target's slot. Crossing the pin boundary adopts the target's group.
export function moveTile(
  ids: string[],
  pins: string[],
  id: string,
  target: string,
): BoardLayout {
  const order = [...ids],
    from = order.indexOf(id),
    to = order.indexOf(target);
  if (from < 0 || to < 0 || from === to) return { order, pins };
  order.splice(from, 1);
  order.splice(to, 0, id);
  const pinned = new Set(pins);
  if (pinned.has(target)) pinned.add(id);
  else pinned.delete(id);
  return { order, pins: order.filter((k) => pinned.has(k)) };
}

export function readDemo(name: string): DemoLayout {
  try {
    const raw = localStorage.getItem("example-board:" + name);
    if (raw) {
      const data = JSON.parse(raw) as DemoLayout;
      if (
        [data.order, data.pins, data.hidden].every(
          (ids) =>
            Array.isArray(ids) && ids.every((x) => typeof x === "string"),
        )
      )
        return {
          ...data,
          names:
            data.names &&
            typeof data.names === "object" &&
            Object.values(data.names).every((v) => typeof v === "string")
              ? data.names
              : {},
        };
    }
  } catch {
    /* Private browsing can disable storage. */
  }
  return defaultDemo;
}

export function elapsed(job: Job, now: number) {
  if (job.model === "upload" || missingReceipt(job)) return null;
  const done = terminal(job.status);
  const end = done ? (job.finished ?? job.checked) : now;
  if (done && end < job.created) return null;
  const seconds = Math.max(0, Math.floor((end - job.created) / 1000));
  if (done && seconds === 0) return "不足 1 秒";
  const parts = [Math.floor(seconds / 60) % 60, seconds % 60];
  if (seconds >= 3600) parts.unshift(Math.floor(seconds / 3600));
  return parts.map((n) => String(n).padStart(2, "0")).join(":");
}

export type FolderRow = Folder & {
  path: string;
  depth: number;
  descendants: number;
  color: number;
};

// Use the same pre-order traversal for navigation, destination and move menus.
export function folderRows(folders: Folder[]): FolderRow[] {
  const children = new Map<string, Folder[]>();
  for (const folder of folders) {
    const parent = folder.parent || "";
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent)!.push(folder);
  }
  const rows: FolderRow[] = [];
  const parents = new Map<string, FolderRow>();
  const stack = [...(children.get("") || [])].reverse();
  let color = 0;
  while (stack.length) {
    const f = stack.pop()!;
    const p = parents.get(f.parent);
    const row: FolderRow = {
      ...f,
      path: p ? p.path + " / " + f.name : f.name,
      depth: p ? p.depth + 1 : 0,
      descendants: 0,
      color: p ? p.color : color++,
    };
    rows.push(row);
    parents.set(f.id, row);
    const sub = children.get(f.id);
    if (sub) for (let i = sub.length - 1; i >= 0; --i) stack.push(sub[i]);
  }
  for (let i = rows.length - 1; i >= 0; --i) {
    const p = parents.get(rows[i].parent);
    if (p) p.descendants += 1 + rows[i].descendants;
  }
  return rows;
}

export function visibleFolders(
  rows: FolderRow[],
  collapsed: Set<string>,
  search: string,
) {
  const term = search.trim().toLowerCase();
  if (term) {
    const keep = new Set<string>();
    for (let i = rows.length - 1; i >= 0; --i) {
      const f = rows[i];
      if (keep.has(f.id) || f.name.toLowerCase().includes(term)) {
        keep.add(f.id);
        keep.add(f.parent);
      }
    }
    return rows.filter((f) => keep.has(f.id));
  }
  const open: FolderRow[] = [];
  for (let i = 0; i < rows.length; ++i) {
    const f = rows[i];
    open.push(f);
    if (collapsed.has(f.id)) i += f.descendants;
  }
  return open;
}
