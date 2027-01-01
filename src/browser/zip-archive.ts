import { unzipSync } from "fflate";

import { ConversionError } from "../domain/errors";
import type { EpubArchive } from "../epub/archive";
import { normalizeEpubPath } from "../utils/epub-path";

export function openZipArchive(data: Uint8Array): EpubArchive {
  const entryNames = new Map<string, string>();

  try {
    unzipSync(data, {
      filter: ({ name }) => {
        entryNames.set(toEntryKey(decodeEntryName(name)), name);
        return false;
      },
    });
  } catch {
    throw ConversionError.fatal("ARCHIVE_INVALID", "input is not a readable EPUB archive.");
  }

  return {
    // Inflate entries on demand, so unused fonts and media cost no memory.
    async read(resourcePath) {
      const entryName = entryNames.get(toEntryKey(resourcePath));
      const content = entryName === undefined
        ? undefined
        : unzipSync(data, { filter: ({ name }) => name === entryName })[entryName];

      if (!content) {
        throw new Error(`archive entry does not exist: ${resourcePath}`);
      }

      return content;
    },
  };
}

function toEntryKey(value: string): string {
  return normalizeEpubPath(value).replace(/^\/+/, "");
}

// fflate reads names as Latin-1 when an archive does not flag them as UTF-8.
// EPUB requires UTF-8, so reinterpret those bytes whenever they are valid.
function decodeEntryName(name: string): string {
  if (!/[\x80-\xff]/.test(name) || /[^\x00-\xff]/.test(name)) {
    return name;
  }

  try {
    const bytes = Uint8Array.from(name, (character) => character.charCodeAt(0));
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return name;
  }
}
