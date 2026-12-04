'use client';

import { apiDelete, apiPatch, apiPost } from '@/lib/api';
import type { EditInput } from '@/lib/contract';
import { useApi } from '@/lib/use-api';

/** One list of things a club sells. They all load, save and archive alike. */
export function useCatalogue<Item extends { id: string; active: boolean }, Input extends object>(slug: string, path: 'tiers' | 'classes' | 'coaching' | 'packages' | 'pass-plans') {
  const base = `/clubs/${slug}/manage/${path}`;
  const list = useApi<Item[]>(base);
  const replace = (item: Item) => {
    const current = list.data ?? [];
    const next = current.some(candidate => candidate.id === item.id) ? current.map(candidate => (candidate.id === item.id ? item : candidate)) : [...current, item];
    list.setData([...next.filter(candidate => candidate.active), ...next.filter(candidate => !candidate.active)]);
    return item;
  };
  return {
    items: list.data?.filter(item => item.active) ?? null, archived: list.data?.filter(item => !item.active) ?? [],
    error: list.error, reload: list.reload,
    save: async (id: string | null, input: Input | EditInput<Input>) => replace(await (id ? apiPatch<Item>(`${base}/${id}`, input) : apiPost<Item>(base, input))),
    archive: async (id: string) => replace(await apiDelete<Item>(`${base}/${id}`)),
    restore: async (id: string) => replace(await apiPatch<Item>(`${base}/${id}`, { active: true })),
  };
}
