// The project ZIP editor is the site's (web/threemf/projectzip.js). Only the inflate
// differs: Node 20.10 supports the CLI but not DecompressionStream('deflate-raw').
// Both Node and Deno provide zlib, including on that minimum Node version.
import { inflateRaw } from 'node:zlib';
import { ProjectZip as SiteProjectZip } from '../../web/threemf/projectzip.js';

export class ProjectZip extends SiteProjectZip {
  inflate(raw) {
    return new Promise((resolve, reject) => {
      inflateRaw(raw, (error, result) => error ? reject(error) : resolve(result));
    });
  }
}
