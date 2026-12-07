import type { MapDecoration } from '@/lib/contract';

export function decorationName(item: MapDecoration) {
  switch (item.type) {
    case 'WALL': return 'Wall';
    case 'DIVIDER': return 'Divider';
    case 'DOOR': return 'Door';
    case 'CHAIR': return 'Chair';
    case 'FRIDGE': return 'Fridge';
    case 'ADMIN_AREA': return 'Admin area';
    case 'LABEL': return item.text ? `Label: ${item.text}` : 'Empty label';
  }
}
