import Form from 'next/form';
import { Search } from 'lucide-react';
import { Button } from '@/components/ui/button';

/** A real form, so it works before any script has loaded. */
export const ClubSearch = ({ value = '' }: { value?: string }) => <Form action="/clubs" role="search" className="flex max-w-xl gap-2">
  <div className="relative min-w-0 flex-1"><Search size={18} aria-hidden className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
    <input key={value} type="search" name="search" defaultValue={value} aria-label="Club name or area" placeholder="Club name or area" maxLength={80} className="min-h-12! pl-10!" /></div>
  <Button type="submit" size="lg">Search</Button>
</Form>;
