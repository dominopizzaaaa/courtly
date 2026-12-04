/** One bounded pass of one kind of background work. */
export type Job = {
  name: string;
  /** `until` is when to stop starting new calls to a provider, in milliseconds
   * since 1970. A host may freeze or end the process soon after. */
  run: (until: number) => Promise<unknown>;
  /** Also run after every successful write on serverless hosting. */
  afterWrites?: () => boolean;
};
