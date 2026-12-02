import type { Platform, PublishPackage, Video } from '../../../shared/types.ts';

/**
 * Where a finished package goes. v1 only prepares a folder you upload from by hand; API publishing
 * (YouTube Data API, Meta Graph API) or schedulers (Metricool, Buffer) can implement this later.
 */
export interface Publisher {
  readonly name: string;
  publish(pkg: PublishPackage, video: Video): Promise<{ note: string; urls?: Partial<Record<Platform, string>> }>;
}

export class FolderPublisher implements Publisher {
  readonly name = 'folder';
  async publish(pkg: PublishPackage) {
    return { note: `Upload package ready in ${pkg.dir}` };
  }
}
