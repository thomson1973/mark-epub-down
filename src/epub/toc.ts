
import { XMLParser } from "fast-xml-parser";
import path from "path-browserify";

import type { ParsedPackageDocument, TocDocument, TocItem } from "../domain/types";
import { WarningCollector } from "../domain/warnings";
import { resolveEpubHref } from "../utils/epub-path";
import { readArchiveText, type EpubArchive, type XhtmlParser } from "./archive";

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "",
  removeNSPrefix: true,
  trimValues: true,
});

export async function parseTocDocument(
  archive: EpubArchive,
  parseXhtml: XhtmlParser,
  packageDocument: ParsedPackageDocument,
  warnings: WarningCollector,
): Promise<TocDocument> {
  const navItemId = packageDocument.navigation.navItemId;
  if (navItemId) {
    const navItem = packageDocument.manifestById.get(navItemId);
    if (navItem) {
      const navDocumentPath = path.join(packageDocument.opfDirectory, navItem.href);
      const navDocument = await parseNavDocument(archive, parseXhtml, navDocumentPath, warnings);
      if (navDocument) {
        return navDocument;
      }
    }
  }

  const ncxItemId = packageDocument.navigation.ncxItemId;
  if (ncxItemId) {
    const ncxItem = packageDocument.manifestById.get(ncxItemId);
    if (ncxItem) {
      const ncxDocumentPath = path.join(packageDocument.opfDirectory, ncxItem.href);
      const ncxDocument = await parseNcxDocument(archive, ncxDocumentPath, warnings);
      if (ncxDocument) {
        return ncxDocument;
      }
    }
  }

  warnings.add("TOC_MISSING", "table of contents metadata could not be read; the generated TOC section will be empty.");

  return {
    source: "missing",
    items: [],
  };
}

async function parseNavDocument(
  archive: EpubArchive,
  parseXhtml: XhtmlParser,
  navDocumentPath: string,
  warnings: WarningCollector,
): Promise<TocDocument | null> {
  let navContent: string;
  try {
    navContent = await readArchiveText(archive, navDocumentPath);
  } catch {
    warnings.add("TOC_NAV_UNREADABLE", `nav TOC document could not be read; trying other TOC sources: ${navDocumentPath}`);
    return null;
  }

  let document: Document;
  try {
    document = parseXhtml(navContent);
  } catch {
    warnings.add("TOC_NAV_INVALID", `nav TOC document could not be parsed; trying other TOC sources: ${navDocumentPath}`);
    return null;
  }

  const navNodes = Array.from(document.querySelectorAll("nav")) as Element[];
  const tocNode = navNodes.find((node) => {
    const type = node.getAttribute("epub:type") ?? node.getAttribute("type");
    return type === "toc";
  });

  if (!tocNode) {
    return null;
  }

  const list = tocNode.querySelector("ol, ul");

  return {
    source: "nav",
    items: list ? readNavList(list, navDocumentPath) : [],
  };
}

function readNavList(list: Element, navDocumentPath: string): TocItem[] {
  const items: TocItem[] = [];

  for (const child of Array.from(list.children)) {
    if (child.tagName.toLowerCase() !== "li") {
      continue;
    }

    const link = findOwnElement(child, "a");
    const labelNode = link ?? findOwnElement(child, "span");
    const nestedList = findOwnElement(child, "ol, ul");

    items.push({
      label: labelNode?.textContent?.trim() ?? "",
      href: resolveTocHref(navDocumentPath, link?.getAttribute("href")),
      children: nestedList ? readNavList(nestedList, navDocumentPath) : [],
    });
  }

  return items.filter((item) => item.label.length > 0);
}

// Skip matches that belong to nested entries, so an unlinked heading keeps its
// own label. jsdom's `:scope > a` is not reliable here: it can match deeper
// descendants.
function findOwnElement(listItem: Element, selector: string): Element | undefined {
  return Array.from(listItem.querySelectorAll(selector)).find(
    (element) => element.parentElement?.closest("li") === listItem,
  );
}

async function parseNcxDocument(
  archive: EpubArchive,
  ncxDocumentPath: string,
  warnings: WarningCollector,
): Promise<TocDocument | null> {
  let ncxContent: string;
  try {
    ncxContent = await readArchiveText(archive, ncxDocumentPath);
  } catch {
    warnings.add("TOC_NCX_UNREADABLE", `NCX TOC document could not be read; trying other TOC sources: ${ncxDocumentPath}`);
    return null;
  }

  let parsed: {
    ncx?: {
      navMap?: {
        navPoint?: Array<Record<string, unknown>> | Record<string, unknown>;
      };
    };
  };
  try {
    parsed = xmlParser.parse(ncxContent) as {
      ncx?: {
        navMap?: {
          navPoint?: Array<Record<string, unknown>> | Record<string, unknown>;
        };
      };
    };
  } catch {
    warnings.add("TOC_NCX_INVALID", `NCX TOC document could not be parsed; trying other TOC sources: ${ncxDocumentPath}`);
    return null;
  }

  const navPoints = asArray(parsed.ncx?.navMap?.navPoint);

  return {
    source: "ncx",
    items: navPoints.map((navPoint) => readNavPoint(navPoint, ncxDocumentPath)).filter((item) => item.label.length > 0),
  };
}

function readNavPoint(navPoint: Record<string, unknown>, ncxDocumentPath: string): TocItem {
  const label = readText(navPoint.navLabel) ?? "";
  const href = resolveTocHref(ncxDocumentPath, readContentSource(navPoint.content));

  return {
    label,
    href,
    children: asArray(navPoint.navPoint).map((child) =>
      readNavPoint(child as Record<string, unknown>, ncxDocumentPath),
    ),
  };
}

function resolveTocHref(baseDocumentPath: string, href: string | null | undefined): string | undefined {
  if (!href) {
    return undefined;
  }

  const resolved = resolveEpubHref(baseDocumentPath, href);
  return resolved.kind === "internal" ? resolved.targetKey : undefined;
}

function readText(value: unknown): string | undefined {
  if (!value || typeof value !== "object") {
    return undefined;
  }

  const textNode = (value as { text?: unknown }).text;

  if (typeof textNode === "string") {
    return textNode;
  }

  if (Array.isArray(textNode)) {
    const first = textNode.find((entry) => typeof entry === "string");
    return typeof first === "string" ? first : undefined;
  }

  return undefined;
}

function readContentSource(value: unknown): string | undefined {
  if (!value || typeof value !== "object") {
    return undefined;
  }

  const src = (value as { src?: unknown }).src;
  return typeof src === "string" ? src : undefined;
}

function asArray<T>(value: T | T[] | undefined): T[] {
  if (!value) {
    return [];
  }

  return Array.isArray(value) ? value : [value];
}
