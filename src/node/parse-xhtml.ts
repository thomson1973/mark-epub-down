import { JSDOM } from "jsdom";

export function parseXhtml(source: string): Document {
  return new JSDOM(source, { contentType: "application/xhtml+xml" }).window.document;
}
