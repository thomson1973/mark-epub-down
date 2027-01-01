import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import extract from "extract-zip";

export async function createWorkingDirectory(): Promise<string> {
  return mkdtemp(path.join(tmpdir(), "epub2md-"));
}

export async function extractArchive(inputPath: string, workingDirectory: string): Promise<void> {
  await extract(inputPath, { dir: workingDirectory });
}

export async function readArchiveFile(workingDirectory: string, resourcePath: string): Promise<Buffer> {
  try {
    return await readFile(path.join(workingDirectory, resourcePath));
  } catch (error) {
    // Some producers also store the percent-encoded form as the archive name.
    const encodedPath = encodeURI(resourcePath);
    if (encodedPath === resourcePath) {
      throw error;
    }

    return readFile(path.join(workingDirectory, encodedPath));
  }
}

export async function cleanupWorkingDirectory(workingDirectory: string): Promise<void> {
  await rm(workingDirectory, { recursive: true, force: true });
}
