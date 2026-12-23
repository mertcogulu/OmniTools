/**
 * Saving several files at once: into a folder the user picks (Chrome and Edge,
 * File System Access API), or as individual downloads elsewhere.
 */
import { ToolError } from "@/lib/validation/errors";

interface DirectoryPickerWindow {
  showDirectoryPicker?: (options?: { mode?: "readwrite"; id?: string }) => Promise<FileSystemDirectoryHandle>;
}

export function canPickFolder(): boolean {
  return typeof window !== "undefined" && typeof (window as DirectoryPickerWindow).showDirectoryPicker === "function";
}

/** Ask for a folder; null when the browser can't or the user closed the picker. */
export async function pickFolder(id: string): Promise<FileSystemDirectoryHandle | null> {
  const picker = (window as DirectoryPickerWindow).showDirectoryPicker;
  if (!picker) return null;
  try {
    return await picker({ mode: "readwrite", id });
  } catch {
    return null;
  }
}

/**
 * Write files under `root`, creating folders from "/"-separated paths. A file
 * that can't be written is counted and the rest continue; a cancel stops all.
 */
export async function writeToFolder(
  root: FileSystemDirectoryHandle,
  items: readonly { path: string; blob: Blob }[],
  onProgress: (done: number, total: number) => void,
  signal?: AbortSignal,
): Promise<{ written: number; failed: number }> {
  const total = items.reduce((n, i) => n + i.blob.size, 0);
  const folders = new Map<string, FileSystemDirectoryHandle>([["", root]]);
  const folderFor = async (parts: string[]) => {
    let key = "";
    let dir = root;
    for (const part of parts) {
      key = key ? `${key}/${part}` : part;
      let next = folders.get(key);
      if (!next) {
        next = await dir.getDirectoryHandle(part, { create: true });
        folders.set(key, next);
      }
      dir = next;
    }
    return dir;
  };
  let done = 0;
  let failed = 0;
  onProgress(0, total);
  for (const item of items) {
    if (signal?.aborted) throw new ToolError("aborted");
    try {
      const parts = item.path.split("/").filter(Boolean);
      const folder = await folderFor(parts.slice(0, -1));
      const handle = await folder.getFileHandle(parts[parts.length - 1]!, { create: true });
      const writable = await handle.createWritable();
      await writable.write(item.blob);
      await writable.close();
    } catch {
      failed++;
    }
    done += item.blob.size;
    onProgress(done, total);
  }
  return { written: items.length - failed, failed };
}

/** Start a download of one Blob under the given name. */
export function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
