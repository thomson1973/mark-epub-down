import { convertArchive } from "./application/convert-archive";
import { parseXhtml } from "./browser/parse-xhtml";
import { openZipArchive } from "./browser/zip-archive";
import type { WarningRecord } from "./domain/types";

export { ConversionError } from "./domain/errors";
export type { WarningRecord } from "./domain/types";

export interface ConvertEpubDataOptions {
  extractImages?: boolean;
  /** Directory used in Markdown image links and asset paths. Defaults to `assets`. */
  assetDirectory?: string;
}

export interface ConvertedAsset {
  /** Path relative to the Markdown file, including `assetDirectory`. */
  path: string;
  mediaType: string;
  data: Uint8Array;
}

export interface ConvertEpubDataResult {
  markdown: string;
  assets: ConvertedAsset[];
  warnings: WarningRecord[];
}

export async function convertEpubData(
  data: Uint8Array | ArrayBuffer,
  options: ConvertEpubDataOptions = {},
): Promise<ConvertEpubDataResult> {
  const assetDirectory = options.assetDirectory ?? "assets";
  const archive = openZipArchive(data instanceof Uint8Array ? data : new Uint8Array(data));
  const result = await convertArchive(archive, parseXhtml, {
    assetLinkPrefix: options.extractImages ? assetDirectory : undefined,
  });

  return {
    markdown: result.markdown,
    assets: result.assets.map((asset) => ({
      path: `${assetDirectory}/${asset.outputRelativePath}`,
      mediaType: asset.mediaType,
      data: asset.data,
    })),
    warnings: result.warnings,
  };
}
