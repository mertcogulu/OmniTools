/**
 * Relative paths of files that came from a folder (picked with the folder
 * button or dropped as a folder), e.g. "Holiday/day 1/IMG_0001.jpg".
 * Files chosen one by one have just their name.
 */
const paths = new WeakMap<File, string>();

export function setRelativePath(file: File, path: string): void {
  paths.set(file, path);
}

export function relativePath(file: File): string {
  return paths.get(file) || file.webkitRelativePath || file.name;
}

/** Read every file under dropped items, keeping folder paths. */
export async function filesFromDataTransfer(items: DataTransferItemList): Promise<File[]> {
  const entries = Array.from(items)
    .map((i) => (i.kind === "file" ? i.webkitGetAsEntry?.() : null))
    .filter((e): e is FileSystemEntry => !!e);
  const out: File[] = [];
  async function walk(entry: FileSystemEntry, prefix: string): Promise<void> {
    if (entry.isFile) {
      const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
      setRelativePath(file, prefix + file.name);
      out.push(file);
    } else if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      // readEntries returns at most ~100 entries per call.
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
        if (!batch.length) break;
        for (const child of batch) await walk(child, `${prefix}${entry.name}/`);
      }
    }
  }
  for (const entry of entries) await walk(entry, "");
  return out;
}
