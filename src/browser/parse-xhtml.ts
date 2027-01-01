export function parseXhtml(source: string): Document {
  const document = new DOMParser().parseFromString(source, "application/xhtml+xml");

  // Browsers report XML errors inside the returned document instead of throwing.
  if (document.getElementsByTagName("parsererror").length > 0) {
    throw new Error("source is not well-formed XHTML");
  }

  return document;
}
