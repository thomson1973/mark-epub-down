import { ConversionError } from "../domain/errors";
import type { SpineDocument } from "../domain/types";
import { readArchiveText, type EpubArchive, type XhtmlParser } from "./archive";

export interface LoadedSpineDocument {
  spineDocument: SpineDocument;
  document: Document;
}

export async function loadSpineDocuments(
  archive: EpubArchive,
  parseXhtml: XhtmlParser,
  spineDocuments: SpineDocument[],
): Promise<LoadedSpineDocument[]> {
  return Promise.all(
    spineDocuments.map(async (spineDocument) => {
      let source: string;
      try {
        source = await readArchiveText(archive, spineDocument.relativePath);
      } catch {
        throw ConversionError.fatal(
          "CONTENT_UNREADABLE",
          `spine content resource could not be read: ${spineDocument.relativePath}`,
        );
      }

      try {
        return {
          spineDocument,
          document: parseXhtml(source),
        };
      } catch {
        throw ConversionError.fatal(
          "CONTENT_INVALID",
          `spine content resource could not be parsed as XHTML: ${spineDocument.relativePath}`,
        );
      }
    }),
  );
}
