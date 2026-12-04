import type { Job } from '../jobs.js';

/** Repeated work of this slice. Each job must be safe to run twice at once. */
export const bookingsJobs: Job[] = [];
