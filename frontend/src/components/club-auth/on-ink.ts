/** Buttons on a club's deep ink surfaces. Plain strings, so server and client pages share them. */
/** Light on ink, with `variant="outline"`: the main action. */
export const onInkPrimary = 'border-transparent';
/** Plain text on ink, with `variant="ghost"`, such as a link in a bar. */
export const onInkQuiet = 'text-surface hover:bg-surface/10 hover:text-surface';
/** The quieter action beside the main one, with `variant="ghost"`. */
export const onInkSecondary = `border border-surface/40 ${onInkQuiet}`;
