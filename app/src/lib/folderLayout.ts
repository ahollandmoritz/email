// An account's folders as the sidebar lays them out: its special folders (Inbox, Sent, Archive…)
// first, in a fixed order, each with the folders under it; then the rest as a tree.
//
// Outlook and most servers let Inbox, Archive and the like have subfolders ("Archive/2024"):
// they're shown under their folder, as other mail apps do, not under a second "Archive" in the
// tree. Gmail has none (its own folders can't hold labels), so it looks as it always has. On
// servers that keep every folder under INBOX ("INBOX.Work": Courier, some Dovecot setups), that's
// the server's layout, not the user's: those folders are the tree, not Inbox's subfolders.
//
// No imports beyond types: the unit tests run it as is.

import type { Folder, FolderRole } from '../types';

export interface TreeNode {
  /** The account and the folder's whole path: what its open/closed state is remembered by. */
  key: string;
  name: string;
  depth: number;
  /** null: a level the server only implies (a parent that isn't a folder of its own). */
  folder: Folder | null;
  children: TreeNode[];
}

export const ROLE_ORDER: Exclude<FolderRole, null>[] = ['inbox', 'flagged', 'important', 'sent', 'drafts', 'archive', 'all', 'junk', 'trash'];

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function isInboxPath(f: Folder): boolean {
  return f.path.length === 1 && f.path[0]?.toUpperCase() === 'INBOX';
}

const special = (f: Folder) => !!f.role || isInboxPath(f);

/** `path` lies under `base` (INBOX in any case, as IMAP has it). */
function under(path: string[], base: string[]): boolean {
  return path.length > base.length && base.every((s, i) => (i === 0 && s.toUpperCase() === 'INBOX' ? path[0]!.toUpperCase() === 'INBOX' : path[i] === s));
}

/** The special folders, in their fixed order. */
export function roleFolders(folders: Folder[]): Folder[] {
  return folders
    .filter((f) => f.selectable && special(f))
    .sort((a, b) => {
      const ra = ROLE_ORDER.indexOf(a.role ?? 'inbox');
      const rb = ROLE_ORDER.indexOf(b.role ?? 'inbox');
      return ra - rb || collator.compare(a.displayName, b.displayName);
    });
}

/** `folders` as a tree below `base`, its top level at `depth`. Levels with nothing selectable
 *  under them (Gmail's "[Gmail]", whose folders are all special) are left out. */
function buildTree(accountId: number, folders: Folder[], base: string[], depth: number): TreeNode[] {
  const root: TreeNode = { key: '', name: '', depth: depth - 1, folder: null, children: [] };
  const index = new Map<string, TreeNode>();
  for (const f of folders) {
    let parent = root;
    for (let i = base.length; i < f.path.length; i++) {
      const key = `${accountId}/${f.path.slice(0, i + 1).join('\u0001')}`;
      let node = index.get(key);
      if (!node) {
        node = { key, name: f.path[i]!, depth: depth + i - base.length, folder: null, children: [] };
        index.set(key, node);
        parent.children.push(node);
      }
      if (i === f.path.length - 1) {
        node.folder = f;
        if (f.displayName) node.name = f.displayName;
      }
      parent = node;
    }
  }
  const prune = (nodes: TreeNode[]): TreeNode[] =>
    nodes
      .map((n) => ({ ...n, children: prune(n.children) }))
      .filter((n) => n.children.length > 0 || (n.folder?.selectable ?? false))
      .sort((a, b) => collator.compare(a.name, b.name));
  return prune(root.children);
}

export interface FolderLayout {
  /** The special folders, each as a node holding the folders under it (none on Gmail). */
  roles: TreeNode[];
  /** The rest. */
  tree: TreeNode[];
}

export function folderLayout(accountId: number, folders: Folder[]): FolderLayout {
  const roles = roleFolders(folders);
  const inbox = roles.find(isInboxPath);
  // Every other folder under INBOX: the server's layout (INBOX.Sent, INBOX.Work).
  const others = folders.filter((f) => f !== inbox);
  const inboxIsRoot = !!inbox && others.length > 0 && others.every((f) => under(f.path, inbox.path));
  const holders = roles.filter((r) => !(inboxIsRoot && r === inbox));
  const owned = new Map<number, Folder[]>();
  const rest: Folder[] = [];
  for (const f of folders) {
    if (special(f)) continue;
    // The nearest special folder above it holds it (Trash, not Inbox, for INBOX/Trash/Old).
    let holder: Folder | undefined;
    for (const r of holders) if (under(f.path, r.path) && (!holder || r.path.length > holder.path.length)) holder = r;
    if (holder) owned.set(holder.id, [...(owned.get(holder.id) ?? []), f]);
    else rest.push(f);
  }
  return {
    roles: roles.map((r) => ({
      key: `${accountId}/${r.path.join('\u0001')}`,
      name: r.displayName,
      depth: 0,
      folder: r,
      children: buildTree(accountId, owned.get(r.id) ?? [], r.path, 1),
    })),
    tree: buildTree(accountId, rest, inboxIsRoot ? inbox!.path : [], 0),
  };
}
