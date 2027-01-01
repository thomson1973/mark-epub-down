import assert from "node:assert/strict";
import { readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";

import {
  buildContainerXml,
  buildContentXhtml,
  buildNavXhtml,
  buildOpfXml,
  createEpubArchive,
} from "./helpers/epub-fixture.mjs";

const require = createRequire(import.meta.url);
const { JSDOM } = require("jsdom");
const { convertEpub } = require("../dist/index.js");
const { convertEpubData, ConversionError } = require("../dist/browser.js");

// The browser entry expects the DOMParser that every browser provides.
globalThis.DOMParser = new JSDOM().window.DOMParser;

function buildBook({ chapterHref = "chapter.xhtml", chapterFile = chapterHref, body = "<p>Body.</p>", files = {}, items = [] } = {}) {
  return {
    mimetype: "application/epub+zip\n",
    "META-INF/container.xml": buildContainerXml(),
    "OEBPS/content.opf": buildOpfXml({
      metadata: { title: "Browser Book", creator: "Author", language: "zh-TW" },
      manifestItems: [
        { id: "nav", href: "nav.xhtml", mediaType: "application/xhtml+xml", properties: "nav" },
        { id: "chapter", href: chapterHref, mediaType: "application/xhtml+xml" },
        ...items,
      ],
      spineIds: ["chapter"],
    }),
    "OEBPS/nav.xhtml": buildNavXhtml(
      `<nav epub:type="toc"><ol><li><a href="${chapterHref}">Chapter</a></li></ol></nav>`,
    ),
    [`OEBPS/${chapterFile}`]: buildContentXhtml(body),
    ...files,
  };
}

async function withBook(files, run, options) {
  const fixture = await createEpubArchive(files, options);
  const outputPath = path.join(path.dirname(fixture.epubPath), `${path.basename(fixture.epubPath, ".epub")}.md`);

  try {
    await run({ data: await readFile(fixture.epubPath), epubPath: fixture.epubPath, outputPath });
  } finally {
    await fixture.cleanup();
    await rm(outputPath, { force: true });
    await rm(outputPath.replace(/\.md$/, ".assets"), { recursive: true, force: true });
  }
}

function buildEncryptionXml(uri) {
  return `<?xml version="1.0"?>
<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#">
  <enc:EncryptedData><enc:CipherData><enc:CipherReference URI="${uri}"/></enc:CipherData></enc:EncryptedData>
</encryption>`;
}

test("browser entry produces the same output as the Node entry", async () => {
  const image = Buffer.from("fixture:image");
  const files = buildBook({
    body: `<h1 id="top">標題 &amp; Title</h1>
      <p>See <a href="#note">the note</a>, <ruby>漢<rt>kan</rt></ruby>, and<br/>a break.</p>
      <p><img src="images/photo.png" alt="Photo"/></p>
      <table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table>
      <table><tr><th colspan="2">Wide</th></tr><tr><td>1</td><td>2</td></tr></table>
      <aside epub:type="footnote" id="note"><p>Note <a href="#top">back</a></p></aside>`,
    items: [{ id: "image", href: "images/photo.png", mediaType: "image/png" }],
    files: { "OEBPS/images/photo.png": image },
  });

  await withBook(files, async ({ data, epubPath, outputPath }) => {
    const textResult = await convertEpub({ inputPath: epubPath, outputPath });
    const browserTextResult = await convertEpubData(data);
    assert.equal(browserTextResult.markdown, await readFile(outputPath, "utf8"));
    assert.deepEqual(browserTextResult.warnings, textResult.warnings);
    assert.deepEqual(browserTextResult.assets, []);

    const imageResult = await convertEpub({ inputPath: epubPath, outputPath, extractImages: true, overwrite: true });
    const assetDirectory = path.basename(imageResult.assetOutputPath);
    const browserImageResult = await convertEpubData(data, { extractImages: true, assetDirectory });
    assert.equal(browserImageResult.markdown, await readFile(outputPath, "utf8"));
    assert.deepEqual(browserImageResult.warnings, imageResult.warnings);
    assert.deepEqual(
      browserImageResult.assets.map((asset) => [asset.path, asset.mediaType, Buffer.from(asset.data)]),
      [[`${assetDirectory}/images/photo.png`, "image/png", image]],
    );
  });
});

test("browser entry accepts an ArrayBuffer", async () => {
  await withBook(buildBook(), async ({ data }) => {
    const buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
    assert.match((await convertEpubData(buffer)).markdown, /Body\./);
  });
});

for (const flagUtf8Names of [true, false]) {
  test(`browser entry reads non-ASCII names ${flagUtf8Names ? "with" : "without"} the ZIP UTF-8 flag`, async () => {
    await withBook(buildBook({ chapterHref: "第一章.xhtml" }), async ({ data }) => {
      const result = await convertEpubData(data);
      assert.match(result.markdown, /- \[Chapter\]\(#chapter-start\)[\s\S]*Body\./);
      assert.deepEqual(result.warnings, []);
    }, { flagUtf8Names });
  });
}

test("browser entry rejects input that is not an archive", async () => {
  await assert.rejects(
    convertEpubData(new TextEncoder().encode("not an epub")),
    (error) => error instanceof ConversionError && error.code === "ARCHIVE_INVALID",
  );
});

test("browser entry rejects malformed XHTML like the Node entry", async () => {
  await withBook(buildBook({ body: "<p>Unclosed" }), async ({ data, epubPath, outputPath }) => {
    await assert.rejects(convertEpubData(data), { code: "CONTENT_INVALID" });
    await assert.rejects(convertEpub({ inputPath: epubPath, outputPath }), { code: "CONTENT_INVALID" });
  });
});

test("reports encrypted spine content instead of a parse error", async () => {
  const files = buildBook({
    files: {
      "OEBPS/chapter.xhtml": Buffer.from([0x8f, 0x01, 0xfe, 0x33, 0x00]),
      "META-INF/encryption.xml": buildEncryptionXml("OEBPS/chapter.xhtml"),
    },
  });

  await withBook(files, async ({ data, epubPath, outputPath }) => {
    await assert.rejects(convertEpubData(data), { code: "CONTENT_ENCRYPTED" });
    await assert.rejects(convertEpub({ inputPath: epubPath, outputPath }), { code: "CONTENT_ENCRYPTED" });
  });
});

test("converts books that only obfuscate their fonts", async () => {
  const files = buildBook({
    files: {
      "OEBPS/fonts/book.otf": Buffer.from([1, 2, 3]),
      "META-INF/encryption.xml": buildEncryptionXml("OEBPS/fonts/book.otf"),
    },
  });

  await withBook(files, async ({ data }) => {
    assert.match((await convertEpubData(data)).markdown, /Body\./);
  });
});

test("browser entry does not load Node.js-only modules", async () => {
  const visited = new Set();
  const packages = new Set();

  async function visit(filePath) {
    if (visited.has(filePath)) {
      return;
    }

    visited.add(filePath);
    for (const [, request] of (await readFile(filePath, "utf8")).matchAll(/require\("([^"]+)"\)/g)) {
      if (request.startsWith(".")) {
        await visit(require.resolve(path.resolve(path.dirname(filePath), request)));
      } else {
        packages.add(request);
      }
    }
  }

  await visit(require.resolve("../dist/browser.js"));
  assert.deepEqual(
    [...packages].sort(),
    ["fast-xml-parser", "fflate", "path-browserify", "turndown", "turndown-plugin-gfm"],
  );
});
