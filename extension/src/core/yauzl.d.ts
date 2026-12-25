/** The part of yauzl 3 that WinSpace uses. The package has no types of its own. */
declare module "yauzl" {
  import type { Readable } from "node:stream";

  interface Entry {
    fileName: string;
    uncompressedSize: number;
    externalFileAttributes: number;
    versionMadeBy: number;
  }
  interface ZipFile {
    readEntry(): void;
    openReadStream(entry: Entry, callback: (error: Error | null, stream: Readable) => void): void;
    close(): void;
    on(event: "entry", listener: (entry: Entry) => void): this;
    on(event: "end", listener: () => void): this;
    on(event: "error", listener: (error: Error) => void): this;
  }
  const yauzl: {
    open(file: string, options: { lazyEntries: true; autoClose: false }, callback: (error: Error | null, zip: ZipFile) => void): void;
  };
  export default yauzl;
  export type { Entry, ZipFile };
}
