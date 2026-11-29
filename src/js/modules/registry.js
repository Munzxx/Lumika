// Registry of sector modules. This file is a leaf: it imports nothing from the app except constants,
// so core code, the store and every module can use it without import cycles.
//
// A module descriptor looks like this (all fields except id, label, description are optional):
//   id, label, description
//   nav: {id, label}                      menu entry and route (hash) of the module's page
//   defaultData()                         the module's slice of data.moduleData
//   validateData(slice, readers)          returns a clean slice or throws DataError
//   categories: string[]                  extra expense categories
//   fields: {inc?: Field[], exp?: Field[]}  extra inputs on the sale and expense forms
//   extraCosts(entry)                     extra costs derived from a sale: [{cat, amount}]
//   widget(ctx)                           HTML for the overview page
//   view(ctx)                             HTML of the module page
//   submitKinds: string[]                 form kinds (data-form) the module handles
//   handleSubmit(kind, form, ctx)         returns {error} | {message} | {confirm: {message, apply}}
//   collections(data)                     live lists searched by id for edit and delete
//   onRemove(id, data)                    cleanup when an item of the module is deleted
//   dates(data)                           ISO dates of module records, for the year selector
//   csvRows(ctx)                          rows for the CSV export

const modules = new Map();

export function registerModule(descriptor) {
  for (const key of ['id', 'label', 'description']) {
    if (typeof descriptor[key] !== 'string' || descriptor[key] === '') {
      throw new Error(`Module is missing "${key}"`);
    }
  }
  if (modules.has(descriptor.id)) throw new Error(`Module "${descriptor.id}" is already registered`);
  modules.set(descriptor.id, descriptor);
}

export const allModules = () => [...modules.values()];
export const getModule = (id) => modules.get(id);
export const isModuleOn = (data, id) => Boolean(data.company.modules[id]);
export const enabledModules = (data) => allModules().filter((m) => isModuleOn(data, m.id));

/** Expense categories: the base list plus those of enabled modules, "Overig" staying last. */
export function categoriesFor(data, base) {
  const list = base.slice();
  for (const mod of enabledModules(data)) {
    for (const category of mod.categories ?? []) {
      if (!list.includes(category)) list.splice(list.length - 1, 0, category);
    }
  }
  return list;
}

/** Extra form fields of enabled modules for 'inc' or 'exp'. */
export function extraFieldsFor(data, kind) {
  return enabledModules(data).flatMap((mod) => mod.fields?.[kind] ?? []);
}

/** Extra costs the enabled modules derive from one sale. */
export function extraCostsOf(data, entry) {
  return enabledModules(data).flatMap((mod) => mod.extraCosts?.(entry) ?? []);
}
