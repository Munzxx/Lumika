export const findById = (list, id) => list.find((item) => item.id === id);

/** Replaces `old` in the list with `item`, or appends `item` when there is no `old`. */
export function upsert(list, old, item) {
  if (old) list[list.indexOf(old)] = item;
  else list.push(item);
}

export function removeById(list, id) {
  const index = list.findIndex((item) => item.id === id);
  if (index === -1) return false;
  list.splice(index, 1);
  return true;
}
