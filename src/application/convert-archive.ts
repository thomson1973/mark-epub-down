import type { EpubArchive, XhtmlParser } from "../epub/archive";
import { loadSpineDocuments } from "../epub/content";
import { parseContainerDocument } from "../epub/container";
import { assertSpineIsReadable } from "../epub/encryption";
import { parsePackageDocument } from "../epub/opf";
import { buildSpineIndex } from "../epub/spine";
import { parseTocDocument } from "../epub/toc";
import { ConversionError } from "../domain/errors";
import type { ExtractedAssetRecord, WarningRecord } from "../domain/types";
import { WarningCollector } from "../domain/warnings";
import { renderDocument } from "../output/render";
import { cleanXhtmlDocument } from "../transform/cleanup";
import { extractAndRewriteImages, prepareImageElementsForExtraction } from "../transform/images";
import { rewriteInternalLinks, rewriteTocTargets, buildAnchorMap, injectAnchorTargets } from "../transform/links";
import { createMarkdownConverter } from "../transform/markdown";
import { processTables } from "../transform/tables";

export interface ConvertArchiveOptions {
  /** Extracts images and links them below this path. Images are dropped when omitted. */
  assetLinkPrefix?: string;
}

export interface ConvertArchiveResult {
  markdown: string;
  assets: ExtractedAssetRecord[];
  warnings: WarningRecord[];
}

// The conversion core. It must stay free of Node.js APIs because the browser
// entry uses it as well.
export async function convertArchive(
  archive: EpubArchive,
  parseXhtml: XhtmlParser,
  options: ConvertArchiveOptions = {},
): Promise<ConvertArchiveResult> {
  const warnings = new WarningCollector();
  const container = await parseContainerDocument(archive);
  const packageDocument = await parsePackageDocument(archive, container.opfPath);
  const toc = await parseTocDocument(archive, parseXhtml, packageDocument, warnings);
  const spineDocuments = buildSpineIndex(packageDocument);
  await assertSpineIsReadable(archive, spineDocuments);
  const loadedDocuments = await loadSpineDocuments(archive, parseXhtml, spineDocuments);
  const shouldExtractImages = Boolean(options.assetLinkPrefix);

  if (shouldExtractImages) {
    prepareImageElementsForExtraction(loadedDocuments);
  }

  for (const loadedDocument of loadedDocuments) {
    const cleanup = cleanXhtmlDocument(loadedDocument.document, {
      preserveImages: shouldExtractImages,
    });
    if (cleanup.removedTags.length > 0) {
      const uniqueTags = [...new Set(cleanup.removedTags)].join(", ");
      warnings.add(
        "ELEMENTS_DROPPED",
        `dropped non-text elements from ${loadedDocument.spineDocument.relativePath}: ${uniqueTags}`,
      );
    }

    const tableResult = processTables(loadedDocument.document);
    if (tableResult.complexTableCount > 0) {
      const noun = tableResult.complexTableCount === 1 ? "table" : "tables";
      warnings.add(
        "COMPLEX_TABLE_PRESERVED",
        `preserved ${tableResult.complexTableCount} complex ${noun} as HTML because Markdown conversion would be lossy: ${loadedDocument.spineDocument.relativePath}`,
      );
    }
  }

  const anchorMap = buildAnchorMap(
    loadedDocuments.map((loadedDocument) => ({
      idref: loadedDocument.spineDocument.idref,
      relativePath: loadedDocument.spineDocument.relativePath,
      document: loadedDocument.document,
    })),
    warnings,
  );

  for (const loadedDocument of loadedDocuments) {
    rewriteInternalLinks(
      loadedDocument.document,
      loadedDocument.spineDocument.relativePath,
      anchorMap,
      warnings,
    );
    injectAnchorTargets(
      {
        idref: loadedDocument.spineDocument.idref,
        relativePath: loadedDocument.spineDocument.relativePath,
        document: loadedDocument.document,
      },
      anchorMap,
    );
  }

  const rewrittenToc = rewriteTocTargets(toc.items, anchorMap, warnings);
  const assets = shouldExtractImages && options.assetLinkPrefix
    ? await extractAndRewriteImages({
      archive,
      packageDocument,
      loadedDocuments,
      assetLinkPrefix: options.assetLinkPrefix,
      warnings,
    })
    : [];
  const markdownConverter = createMarkdownConverter();
  const body = loadedDocuments
    .filter((loadedDocument) => loadedDocument.spineDocument.linear)
    .map((loadedDocument) => {
      const html = loadedDocument.document.body?.innerHTML;
      if (!html) {
        throw ConversionError.fatal(
          "CONTENT_BODY_MISSING",
          `spine content document is missing a body element: ${loadedDocument.spineDocument.relativePath}`,
        );
      }

      return markdownConverter.turndown(html).trim();
    })
    .filter((fragment) => fragment.length > 0)
    .join("\n\n");

  const markdown = renderDocument({
    metadata: packageDocument.metadata,
    toc: rewrittenToc,
    body,
  });

  return {
    markdown,
    assets,
    warnings: warnings.list(),
  };
}
