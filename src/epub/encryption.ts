import { XMLParser } from "fast-xml-parser";

import { ConversionError } from "../domain/errors";
import type { SpineDocument } from "../domain/types";
import { decodeEpubHrefPath, normalizeEpubPath } from "../utils/epub-path";
import { readArchiveText, type EpubArchive } from "./archive";

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "",
  removeNSPrefix: true,
});

// Obfuscated fonts are also listed in encryption.xml, so only encrypted spine
// documents make a book unreadable.
export async function assertSpineIsReadable(
  archive: EpubArchive,
  spineDocuments: SpineDocument[],
): Promise<void> {
  const encryptedPaths = await readEncryptedPaths(archive);

  if (spineDocuments.some((spineDocument) => encryptedPaths.has(spineDocument.relativePath))) {
    throw ConversionError.fatal(
      "CONTENT_ENCRYPTED",
      "EPUB content is encrypted, most likely by DRM, and cannot be converted.",
    );
  }
}

async function readEncryptedPaths(archive: EpubArchive): Promise<Set<string>> {
  let parsed: unknown;
  try {
    parsed = parser.parse(await readArchiveText(archive, "META-INF/encryption.xml"));
  } catch {
    return new Set();
  }

  const entries = (parsed as { encryption?: { EncryptedData?: unknown } }).encryption?.EncryptedData;
  const uris = (Array.isArray(entries) ? entries : [entries]).map(
    (entry) => entry?.CipherData?.CipherReference?.URI,
  );

  return new Set(
    uris
      .filter((uri): uri is string => typeof uri === "string")
      .map((uri) => normalizeEpubPath(decodeEpubHrefPath(uri))),
  );
}
