import Link from "next/link";
import { SearchX } from "lucide-react";
import { PublicShell } from "@/components/public-booking";
import { button, panel, quietText, secondary } from "@/components/booking/styles";
import { cn } from "@/lib/utils";

/** The link names no club: retrying cannot help, so offer somewhere to go. */
export function ClubNotFound() {
  return (
    <PublicShell>
      <main className="!mx-auto max-w-lg px-5 py-20">
        <div className={cn(panel, "p-8")}>
          <SearchX className={quietText} size={32} aria-hidden="true" />
          <h1 className="!mt-5 !text-2xl">We couldn’t find this club</h1>
          <p className={cn("!mt-3 text-sm leading-relaxed", quietText)}>
            The link may be mistyped, or the club may have closed its booking page. Check the link with the club, or sign in to
            look for clubs on Courtly.
          </p>
          <div className="!mt-6 flex flex-wrap gap-3">
            <Link href="/manage?tab=explore" className={button}>Find a club</Link>
            <Link href="/login" className={secondary}>Sign in</Link>
          </div>
        </div>
      </main>
    </PublicShell>
  );
}
