// A recording FileOps (fs-ops.ts) for the crash-consistency tests (docs/linux-player-update-design.md,
// section 10). Every operation runs on the real disk, so reads and the whole-tree check see what a
// process would see, and is also applied to a model of the storage that keeps, per file and per
// directory, what is only in the page cache and what is durable. `diskAt(cut, variant)` rebuilds
// the disk a power cut after the first `cut` operations would leave, and `materialize` writes it
// out for the launcher's own code to read.
//
// The model: POSIX on ext4 with `data=ordered`, taken on the cautious side.
//   - A file's data and size survive a cut only as they were at its last fsync. A file that was
//     never synced is empty (its name may survive: data=ordered does not order the data of a file
//     with its name, and delayed allocation can leave it empty). Unsynced appends and truncations
//     are lost whole: a cut never keeps part of them.
//   - A name in a directory (a create, mkdir, rename, link, unlink or rmdir) survives in one of two
//     ways, the two variants:
//       `kept`     every name change made before the cut survives. ext4 journals them in order,
//                  so a later commit carries them without any sync; at the cut points between
//                  operations that is every prefix of the changes the journal could have committed;
//       `dropped`  a name change survives only once the directory that holds it was synced: the
//                  directory's names are as they were at its last fsync (design 10, "also with
//                  unsynced renames dropped"). A rename between two directories is then kept in
//                  either, both or neither, as their syncs say.
//   - A mode is the inode's: kept as set in `kept`, as at the file's last fsync in `dropped`.
//   - A hard link shares the inode: a sync through either name syncs the data of both.
// Not modelled: data kept beyond the last fsync (a partial append that the next commit flushed),
// orderings between the two variants (some unsynced names kept and others not), a torn write
// inside one sector, and storage that ignores a flush. Staging's resume rule (stage.ts) cuts a
// part back to its recorded length, so the first does not change its outcome; the last is the
// hardware's (design section 12).
import { link, lstat, mkdir, readdir, readFile, writeFile, chmod } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { realFileOps, type EntryInfo, type FileOps } from './fs-ops.ts';

export type Op =
  | {
      readonly kind: 'createFile';
      readonly path: string;
      readonly bytes: Buffer;
      readonly mode: number;
    }
  | { readonly kind: 'append'; readonly path: string; readonly bytes: Buffer }
  | { readonly kind: 'truncate'; readonly path: string; readonly length: number }
  | { readonly kind: 'syncFile'; readonly path: string }
  | { readonly kind: 'syncDirectory'; readonly path: string }
  | { readonly kind: 'rename'; readonly from: string; readonly to: string }
  | { readonly kind: 'link'; readonly existing: string; readonly path: string }
  | { readonly kind: 'mkdir'; readonly path: string; readonly mode: number }
  | { readonly kind: 'unlink'; readonly path: string }
  | { readonly kind: 'rmdir'; readonly path: string }
  | { readonly kind: 'chmod'; readonly path: string; readonly mode: number };

export type Variant = 'kept' | 'dropped';
export const VARIANTS: readonly Variant[] = ['kept', 'dropped'];

interface FileNode {
  readonly kind: 'file';
  data: Buffer;
  synced: Buffer;
  mode: number;
  syncedMode: number;
}

interface DirNode {
  readonly kind: 'directory';
  entries: Map<string, Node>;
  synced: Map<string, Node>;
  mode: number;
  syncedMode: number;
}

type Node = FileNode | DirNode;

/** A disk as a power cut left it: the tree a materialize writes out. */
export type DiskTree =
  | { readonly kind: 'file'; readonly id: object; readonly bytes: Buffer; readonly mode: number }
  | {
      readonly kind: 'directory';
      readonly mode: number;
      readonly entries: ReadonlyMap<string, DiskTree>;
    };

const newFile = (bytes: Buffer, mode: number, synced = Buffer.alloc(0)): FileNode => ({
  kind: 'file',
  data: bytes,
  synced,
  mode,
  syncedMode: mode,
});

const newDirectory = (mode: number): DirNode => ({
  kind: 'directory',
  entries: new Map(),
  synced: new Map(),
  mode,
  syncedMode: mode,
});

/** Deep copy of a model, inodes shared by links staying shared. */
function cloneTree(root: DirNode): DirNode {
  const copies = new Map<Node, Node>();
  const copy = (node: Node): Node => {
    const known = copies.get(node);
    if (known !== undefined) return known;
    if (node.kind === 'file') {
      const file: FileNode = { ...node };
      copies.set(node, file);
      return file;
    }
    const dir: DirNode = { ...node, entries: new Map(), synced: new Map() };
    copies.set(node, dir);
    for (const [name, child] of node.entries) dir.entries.set(name, copy(child));
    for (const [name, child] of node.synced) dir.synced.set(name, copy(child));
    return dir;
  };
  return copy(root) as DirNode;
}

/** The storage model: the page cache and what is durable, per inode. */
class StorageModel {
  readonly root: DirNode;

  constructor(root: DirNode) {
    this.root = root;
  }

  private parts(path: string): string[] {
    return path === '' ? [] : path.split('/');
  }

  private lookup(path: string): Node {
    let node: Node = this.root;
    for (const part of this.parts(path)) {
      if (node.kind !== 'directory') throw new Error(`model: not a directory on ${path}`);
      const next: Node | undefined = node.entries.get(part);
      if (next === undefined) throw new Error(`model: no ${path}`);
      node = next;
    }
    return node;
  }

  private parentOf(path: string): { dir: DirNode; name: string } {
    const parts = this.parts(path);
    const name = parts.pop();
    if (name === undefined) throw new Error('model: the root has no parent');
    const dir = this.lookup(parts.join('/'));
    if (dir.kind !== 'directory') throw new Error(`model: no directory for ${path}`);
    return { dir, name };
  }

  private file(path: string): FileNode {
    const node = this.lookup(path);
    if (node.kind !== 'file') throw new Error(`model: ${path} is not a file`);
    return node;
  }

  apply(op: Op): void {
    switch (op.kind) {
      case 'createFile': {
        const { dir, name } = this.parentOf(op.path);
        dir.entries.set(name, newFile(Buffer.from(op.bytes), op.mode));
        return;
      }
      case 'append': {
        const file = this.file(op.path);
        file.data = Buffer.concat([file.data, op.bytes]);
        return;
      }
      case 'truncate': {
        const file = this.file(op.path);
        const data = Buffer.alloc(op.length);
        file.data.copy(data, 0, 0, Math.min(op.length, file.data.length));
        file.data = data;
        return;
      }
      case 'syncFile': {
        const node = this.lookup(op.path);
        if (node.kind === 'file') node.synced = node.data;
        node.syncedMode = node.mode;
        return;
      }
      case 'syncDirectory': {
        const node = this.lookup(op.path);
        if (node.kind !== 'directory') throw new Error(`model: ${op.path} is not a directory`);
        node.synced = new Map(node.entries);
        node.syncedMode = node.mode;
        return;
      }
      case 'rename': {
        const from = this.parentOf(op.from);
        const node = from.dir.entries.get(from.name);
        if (node === undefined) throw new Error(`model: no ${op.from}`);
        const to = this.parentOf(op.to);
        from.dir.entries.delete(from.name);
        to.dir.entries.set(to.name, node);
        return;
      }
      case 'link': {
        const node = this.file(op.existing);
        const { dir, name } = this.parentOf(op.path);
        dir.entries.set(name, node);
        return;
      }
      case 'mkdir': {
        const { dir, name } = this.parentOf(op.path);
        dir.entries.set(name, newDirectory(op.mode));
        return;
      }
      case 'unlink':
      case 'rmdir': {
        const { dir, name } = this.parentOf(op.path);
        dir.entries.delete(name);
        return;
      }
      case 'chmod':
        this.lookup(op.path).mode = op.mode;
        return;
    }
  }

  /** The disk after a power cut now, in `variant`. */
  durable(variant: Variant): DiskTree {
    const onPath = new Set<DirNode>();
    const build = (node: DirNode): DiskTree => {
      onPath.add(node);
      const entries = new Map<string, DiskTree>();
      const names = variant === 'kept' ? node.entries : node.synced;
      for (const [name, child] of names) {
        if (child.kind === 'file') {
          entries.set(name, {
            kind: 'file',
            id: child,
            bytes: child.synced,
            mode: variant === 'kept' ? child.mode : child.syncedMode,
          });
        } else if (!onPath.has(child)) {
          // A directory kept under two names (a rename between two directories, each synced at
          // a different time) is written out twice; one inside itself is not followed.
          entries.set(name, build(child));
        }
      }
      onPath.delete(node);
      return {
        kind: 'directory',
        mode: variant === 'kept' ? node.mode : node.syncedMode,
        entries,
      };
    };
    return build(this.root);
  }
}

/** Reads a real directory into a model: everything in it is durable. */
async function readModel(dir: string): Promise<DirNode> {
  const byInode = new Map<number, FileNode>();
  const read = async (path: string): Promise<DirNode> => {
    const info = await lstat(path);
    const node = newDirectory(info.mode & 0o7777);
    for (const name of await readdir(path)) {
      const child = join(path, name);
      const childInfo = await lstat(child);
      if (childInfo.isDirectory()) {
        node.entries.set(name, await read(child));
      } else if (childInfo.isFile()) {
        let file = byInode.get(childInfo.ino);
        if (file === undefined) {
          const bytes = await readFile(child);
          file = newFile(bytes, childInfo.mode & 0o7777, bytes);
          byInode.set(childInfo.ino, file);
        }
        node.entries.set(name, file);
      } else {
        throw new Error('model: only files and directories are modelled');
      }
    }
    node.synced = new Map(node.entries);
    return node;
  };
  return read(dir);
}

/** Writes a disk tree out to `dir` (which must not exist), hard links as links. */
export async function materialize(tree: DiskTree, dir: string): Promise<void> {
  if (tree.kind !== 'directory') throw new Error('materialize: the root is a directory');
  const written = new Map<object, string>();
  const modes: { path: string; mode: number }[] = [];
  const write = async (node: DiskTree & { kind: 'directory' }, path: string): Promise<void> => {
    await mkdir(path, { mode: 0o700 });
    for (const [name, child] of node.entries) {
      const target = join(path, name);
      if (child.kind === 'directory') {
        await write(child, target);
        continue;
      }
      const first = written.get(child.id);
      if (first !== undefined) {
        await link(first, target);
        continue;
      }
      await writeFile(target, child.bytes, { mode: 0o600 });
      written.set(child.id, target);
      modes.push({ path: target, mode: child.mode });
    }
    modes.push({ path, mode: node.mode });
  };
  await write(tree, dir);
  // Modes last, deepest first as pushed: a directory made read-only before its files would
  // refuse them.
  for (const { path, mode } of modes) await chmod(path, mode);
}

/**
 * A FileOps that runs each operation on the disk under `root` and records it. Paths outside the
 * root are refused, so nothing escapes the model.
 */
export class RecordingFileOps implements FileOps {
  readonly root: string;
  readonly ops: Op[] = [];
  private readonly seed: DirNode;
  private readonly inner: FileOps;

  private constructor(root: string, seed: DirNode, inner: FileOps) {
    this.root = root;
    this.seed = seed;
    this.inner = inner;
  }

  /** Records from now, with the disk under `root` as it is taken to be durable. */
  static async over(root: string, inner: FileOps = realFileOps): Promise<RecordingFileOps> {
    return new RecordingFileOps(root, await readModel(root), inner);
  }

  private rel(path: string): string {
    const inside = relative(this.root, path);
    if (inside.startsWith('..') || inside.startsWith(sep)) {
      throw new Error('recording: a path outside the recorded root');
    }
    return inside.split(sep).join('/');
  }

  /** Runs the operation; only one that succeeded is recorded. */
  private async record(op: Op, run: () => Promise<void>): Promise<void> {
    await run();
    this.ops.push(op);
  }

  /** The disk a power cut after the first `cut` operations leaves, in `variant`. */
  diskAt(cut: number, variant: Variant): DiskTree {
    const model = new StorageModel(cloneTree(this.seed));
    for (const op of this.ops.slice(0, cut)) model.apply(op);
    return model.durable(variant);
  }

  async createFile(path: string, bytes: Uint8Array, mode: number): Promise<void> {
    const op: Op = { kind: 'createFile', path: this.rel(path), bytes: Buffer.from(bytes), mode };
    return this.record(op, () => this.inner.createFile(path, bytes, mode));
  }

  async append(path: string, bytes: Uint8Array): Promise<void> {
    const op: Op = { kind: 'append', path: this.rel(path), bytes: Buffer.from(bytes) };
    return this.record(op, () => this.inner.append(path, bytes));
  }

  async truncate(path: string, length: number): Promise<void> {
    return this.record({ kind: 'truncate', path: this.rel(path), length }, () =>
      this.inner.truncate(path, length),
    );
  }

  async syncFile(path: string): Promise<void> {
    return this.record({ kind: 'syncFile', path: this.rel(path) }, () => this.inner.syncFile(path));
  }

  async syncDirectory(path: string): Promise<void> {
    return this.record({ kind: 'syncDirectory', path: this.rel(path) }, () =>
      this.inner.syncDirectory(path),
    );
  }

  async rename(from: string, to: string): Promise<void> {
    return this.record({ kind: 'rename', from: this.rel(from), to: this.rel(to) }, () =>
      this.inner.rename(from, to),
    );
  }

  async link(existing: string, path: string): Promise<void> {
    return this.record({ kind: 'link', existing: this.rel(existing), path: this.rel(path) }, () =>
      this.inner.link(existing, path),
    );
  }

  async mkdir(path: string, mode: number): Promise<void> {
    return this.record({ kind: 'mkdir', path: this.rel(path), mode }, () =>
      this.inner.mkdir(path, mode),
    );
  }

  async unlink(path: string): Promise<void> {
    return this.record({ kind: 'unlink', path: this.rel(path) }, () => this.inner.unlink(path));
  }

  async rmdir(path: string): Promise<void> {
    return this.record({ kind: 'rmdir', path: this.rel(path) }, () => this.inner.rmdir(path));
  }

  async chmod(path: string, mode: number): Promise<void> {
    return this.record({ kind: 'chmod', path: this.rel(path), mode }, () =>
      this.inner.chmod(path, mode),
    );
  }

  async read(path: string, position: number, length: number): Promise<Buffer> {
    this.rel(path);
    return this.inner.read(path, position, length);
  }

  async readdir(path: string): Promise<string[]> {
    this.rel(path);
    return this.inner.readdir(path);
  }

  async lstat(path: string): Promise<EntryInfo> {
    this.rel(path);
    return this.inner.lstat(path);
  }

  async freeBytes(path: string): Promise<number> {
    return this.inner.freeBytes(path);
  }
}
