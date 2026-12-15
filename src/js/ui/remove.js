// Removing one item (entry, recurring item, contact, rule, btw payment or a module's own item) from the data.

import { releaseVatLine } from '../domain/bank-lines.js';
import { findById, removeById } from '../core/collections.js';
import { allModules } from '../modules/registry.js';

export function removeItem(data, id) {
  releaseVatLine(data, findById(data.vatPayments, id));
  for (const list of [data.entries, data.recurring, data.contacts, data.importRules, data.vatPayments]) {
    if (removeById(list, id)) return;
  }
  for (const mod of allModules()) {
    for (const list of mod.collections?.(data) ?? []) {
      if (removeById(list, id)) {
        mod.onRemove?.(id, data);
        return;
      }
    }
  }
}
