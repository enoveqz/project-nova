// Post-edit pass run by the editor store after every change: keeps instance
// sizes (hugging components) and auto-layout frames consistent.
import { layoutPage } from './autolayout';
import { syncInstanceSizes } from './components';
import { activePage } from './ops';
import type { NovaDocument } from './types';

export function normalizeDocument(d: NovaDocument) {
  const page = activePage(d);
  if (!page) return;
  syncInstanceSizes(d.pages, page);
  layoutPage(page);
}
