import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import extract from "extract-zip";

import type { EpubArchive } from "../epub/archive";

export async function withExtractedArchive<T>(
  inputPath: string,
  run: (archive: EpubArchive) => Promise<T>,
): Promise<T> {
  const workingDirectory = await realpath(await mkdtemp(path.join(tmpdir(), "epub2md-")));

  try {
    await extract(inputPath, { dir: workingDirectory });
    return await run({
      read: (resourcePath) => readInside(workingDirectory, resourcePath),
    });
  } finally {
    await rm(workingDirectory, { recursive: true, force: true });
  }
}

// Resource paths come from the book, so neither `../` segments nor extracted
// symlinks may reach files outside the archive.
async function readInside(workingDirectory: string, resourcePath: string): Promise<Uint8Array> {
  const resolvedPath = await realpath(path.join(workingDirectory, resourcePath));

  if (!resolvedPath.startsWith(workingDirectory + path.sep)) {
    throw new Error(`resource is outside the archive: ${resourcePath}`);
  }

  return readFile(resolvedPath);
}
