// Access to EPUB contents, independent of where the archive lives. Paths are
// relative to the archive root and use forward slashes.
export interface EpubArchive {
  read(resourcePath: string): Promise<Uint8Array>;
}

// Parses an XHTML source and throws when it is not well-formed.
export type XhtmlParser = (source: string) => Document;

export async function readArchiveFile(archive: EpubArchive, resourcePath: string): Promise<Uint8Array> {
  try {
    return await archive.read(resourcePath);
  } catch (error) {
    // Some producers also store the percent-encoded form as the archive name.
    const encodedPath = encodeURI(resourcePath);
    if (encodedPath === resourcePath) {
      throw error;
    }

    return archive.read(encodedPath);
  }
}

export async function readArchiveText(archive: EpubArchive, resourcePath: string): Promise<string> {
  return new TextDecoder().decode(await readArchiveFile(archive, resourcePath));
}
