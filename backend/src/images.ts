/** Where a stored club image is served. Image rows never change, so it caches. */
export const clubImageUrl = <T extends string | null | undefined>(id: T) => (id ? `/api/public/images/${id}` : null);
