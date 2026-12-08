'use client';
import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { giveFocusBack, placeToReturnTo } from '@/lib/focus-return';
export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

type PanelProps = React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content>;
/** Notes where the person was while the dialog first draws, before anything in it takes the focus. */
function RememberPlace({ place }: { place: React.RefObject<HTMLElement[]> }) {
  React.useState(() => { place.current = placeToReturnTo(); });
  return null;
}
/** An iPhone opens its calendar over the form as soon as a date box gets the
 * focus, so a form that starts with one starts on the dialog itself. */
function startAtTop(event: Event) {
  const panel = event.target as HTMLElement;
  if (!panel.querySelector('input:enabled, select, textarea, button:enabled')?.matches('[type=date], [type=time]')) return;
  event.preventDefault();
  panel.focus();
}
/** The bare panel under every dialog. Ours open from state rather than from a
 * DialogTrigger, so Radix does not know where the focus has to go back to. */
export const DialogPanel = React.forwardRef<React.ElementRef<typeof DialogPrimitive.Content>, PanelProps>(({ children, ...props }, ref) => {
  const place = React.useRef<HTMLElement[]>([]);
  return <DialogPrimitive.Content ref={ref} onOpenAutoFocus={startAtTop} {...props} onCloseAutoFocus={event => { event.preventDefault(); giveFocusBack(place.current); }}><RememberPlace place={place} />{children}</DialogPrimitive.Content>;
});
DialogPanel.displayName = 'DialogPanel';

/** On a phone a dialog is a sheet fixed to the bottom of the screen. An iPhone
 * opens its keyboard, and its own bar above the keyboard, over that sheet without
 * moving it, hiding the field being typed in and the buttons below. While the
 * keyboard is open the sheet hangs from the top of what is still visible instead,
 * no taller than that, with the field in the middle of it. Zooming is left alone.
 * Rendered inside the sheet, so it finds the sheet without a ref through Radix.
 * A panel that fills the screen (the map editor) renders it too, with `gap={0}`. */
export function AboveKeyboard({ gap = 8 }: { gap?: number }) {
  const marker = React.useRef<HTMLSpanElement>(null);
  React.useEffect(() => {
    const panel = marker.current?.parentElement;
    const view = window.visualViewport;
    if (!panel || !view) return;
    const phone = window.matchMedia('(max-width: 39.99rem)');
    const reset = () => { for (const name of ['top', 'bottom', 'max-height']) panel.style.removeProperty(name); };
    const place = (event?: Event) => {
      const keyboard = phone.matches && Math.abs(view.scale - 1) < 0.01 && window.innerHeight - view.height > 150;
      if (!keyboard) { reset(); return; }
      panel.style.top = `${Math.round(view.offsetTop) + gap}px`;
      panel.style.bottom = 'auto';
      panel.style.maxHeight = `${Math.floor(view.height) - 2 * gap}px`;
      const field = document.activeElement;
      if (event?.type !== 'scroll' && field instanceof HTMLElement && panel.contains(field)) field.scrollIntoView({ block: 'center' });
    };
    // Safari does not always say when its keyboard has finished opening or closing.
    let timers: number[] = [];
    const soon = () => { timers.forEach(clearTimeout); timers = [150, 400, 800].map(wait => window.setTimeout(place, wait)); };
    view.addEventListener('resize', place); view.addEventListener('scroll', place);
    panel.addEventListener('focusin', soon); panel.addEventListener('focusout', soon);
    place();
    return () => {
      timers.forEach(clearTimeout);
      view.removeEventListener('resize', place); view.removeEventListener('scroll', place);
      panel.removeEventListener('focusin', soon); panel.removeEventListener('focusout', soon);
      reset();
    };
  }, [gap]);
  return <span ref={marker} hidden />;
}

/** On a phone the sheet's last button stays clear of the iPhone's home indicator. A panel that
 * sets `p-0` lays out its own edges (FormDialog pads its pinned buttons itself). */
const sheetFoot = (className?: string) => /(?:^|\s)p-0(?:\s|$)/u.test(className ?? '') ? '' : 'max-sm:pb-[max(1.5rem,calc(.75rem+env(safe-area-inset-bottom)))]';

/** `closable={false}` is for a question that must be answered: no X, and neither Escape nor a press outside closes it. */
export const DialogContent = React.forwardRef<React.ElementRef<typeof DialogPrimitive.Content>, PanelProps & { closable?: boolean }>(({ className, children, closable = true, ...props }, ref) => <DialogPrimitive.Portal><DialogPrimitive.Overlay className="dialog-overlay fixed inset-0 z-[60] bg-ink/40 backdrop-blur-sm data-[state=open]:animate-in" /><DialogPanel ref={ref} {...(closable ? {} : { onEscapeKeyDown: (event: KeyboardEvent) => event.preventDefault(), onInteractOutside: (event: Event) => event.preventDefault() })} className={cn('dialog-content fixed left-1/2 top-1/2 z-[70] max-h-[90dvh] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl border border-line bg-surface p-6 shadow-xl max-sm:bottom-0 max-sm:left-0 max-sm:top-auto max-sm:max-h-[calc(100dvh-max(12px,env(safe-area-inset-top)))] max-sm:w-full max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-b-none max-sm:border-x-0 max-sm:border-b-0', sheetFoot(className), className)} {...props}>{children}{closable && <DialogPrimitive.Close className="dialog-close absolute right-3 top-3 z-20 grid h-11 w-11 place-items-center rounded-full text-muted transition-colors hover:bg-sunken hover:text-ink" aria-label="Close dialog"><X size={20}/></DialogPrimitive.Close>}<AboveKeyboard /></DialogPanel></DialogPrimitive.Portal>);
DialogContent.displayName = 'DialogContent';
export const DialogTitle = React.forwardRef<React.ElementRef<typeof DialogPrimitive.Title>, React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>>(({ className, ...props }, ref) => <DialogPrimitive.Title ref={ref} className={cn(className, 'pr-14')} {...props} />);
DialogTitle.displayName = 'DialogTitle';
export const DialogDescription = DialogPrimitive.Description;
