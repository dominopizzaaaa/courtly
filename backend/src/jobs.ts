/** One bounded pass of one kind of background work. */
export type Job = {
  name: string; run: () => Promise<unknown>;
  /** Also run after every successful write on serverless hosting. */
  afterWrites?: () => boolean;
};
