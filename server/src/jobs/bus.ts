import { EventEmitter } from 'node:events';
import type { Job, JobEvent } from '../../../shared/types.ts';

/** In-process pub/sub feeding the SSE endpoints. */
export class Bus {
  private ee = new EventEmitter().setMaxListeners(0);

  jobEvent(e: JobEvent) {
    this.ee.emit(`event:${e.job_id}`, e);
  }
  jobUpdated(job: Job) {
    this.ee.emit('job', job);
    this.ee.emit(`job:${job.id}`, job);
  }
  /** A video changed outside a job (e.g. assets accepted from the inbox). */
  videoUpdated(videoId: string) {
    this.ee.emit('video', videoId);
  }
  onVideo(fn: (videoId: string) => void) {
    this.ee.on('video', fn);
    return () => this.ee.off('video', fn);
  }
  onJobEvent(jobId: string, fn: (e: JobEvent) => void) {
    this.ee.on(`event:${jobId}`, fn);
    return () => this.ee.off(`event:${jobId}`, fn);
  }
  onJob(fn: (job: Job) => void, jobId?: string) {
    const key = jobId ? `job:${jobId}` : 'job';
    this.ee.on(key, fn);
    return () => this.ee.off(key, fn);
  }
}
