// Controller for receipts: adding photos and the forms on the receipts page.

import { PHOTO_MAX_STORED_BYTES } from '../constants.js';
import { isValidIso } from '../core/dates.js';
import { newId } from '../core/ids.js';
import { parseMoney } from '../core/money.js';
import { PhotoError, shrinkPhoto } from '../core/image.js';
import { linkReceipt, newReceipt } from '../domain/receipts.js';
import { deletePhoto, putPhoto, storageUsage } from '../store/photos.js';
import { store } from '../store/instance.js';
import { nowMs } from '../core/clock.js';
import { render } from './render.js';
import { state } from './state.js';
import { toast } from './toast.js';
import { forgetPhoto } from './photo-dom.js';

/**
 * Shrinks and stores the chosen photos, one receipt per photo. With `entryId` the receipts are
 * linked to that expense at once. Photos that fail are reported; the others are kept.
 * @returns {Promise<string[]>} ids of the receipts that were added
 */
export async function addPhotos(files, entryId = '') {
  const ids = [];
  let added = 0;
  let firstError = '';
  for (const file of files) {
    try {
      if (!file.type.startsWith('image/') && file.type !== '') throw new PhotoError('Alleen foto\'s worden ondersteund (JPEG of PNG). PDF\'s volgen later.');
      const blob = await shrinkPhoto(file);
      if (blob.size > PHOTO_MAX_STORED_BYTES) throw new PhotoError('Deze foto blijft te groot, ook na verkleinen');
      const receipt = newReceipt({ size: blob.size });
      await putPhoto(receipt.id, blob); // the photo first: a receipt never exists without it
      store.data.receipts.push(receipt);
      if (entryId) linkReceipt(store.data, receipt.id, entryId);
      ids.push(receipt.id);
      added += 1;
    } catch (error) {
      firstError ||= error instanceof PhotoError ? error.message : 'Het opslaan van de foto lukte niet. Misschien is de opslag van je browser vol.';
    }
  }
  if (added) store.save();
  render();
  const usage = added ? await storageUsage() : null;
  if (firstError) toast(added ? `${added} foto('s) bewaard. ${firstError}` : firstError);
  else if (usage?.nearlyFull) toast('De opslag van je browser raakt vol. Maak een back-up en verwijder oude foto\'s als dat nodig is.');
  else if (added) toast(added === 1 ? 'Foto bewaard' : `${added} foto's bewaard`);
  return ids;
}

/** Removes a receipt's photo from the photo store, called when the receipt is deleted. */
export function dropPhoto(id) {
  forgetPhoto(id);
  return deletePhoto(id).catch(() => {});
}

const optionalAmount = (raw) => (raw === '' ? undefined : parseMoney(raw));

/** Form "rcpt": the facts about a receipt. Date and amount are optional, but must be valid when given. */
export function submitReceipt(form, ctx) {
  const receipt = ctx.data.receipts.find((r) => r.id === ctx.state.edit);
  if (!receipt) return { error: 'Deze bon bestaat niet meer.' };
  const date = form.get('date');
  const amount = optionalAmount(form.get('amount'));
  if (date !== '' && !isValidIso(date)) return { error: 'Kies een geldige datum.' };
  if (amount !== undefined && (Number.isNaN(amount) || amount <= 0)) return { error: 'Vul een bedrag in dat groter is dan nul, bijvoorbeeld 14,64.' };
  receipt.name = form.get('name');
  receipt.party = form.get('party');
  receipt.note = form.get('note');
  if (date) receipt.date = date;
  else delete receipt.date;
  if (amount !== undefined) receipt.amount = amount;
  else delete receipt.amount;
  return { message: 'Bon bijgewerkt' };
}

/** Form "rlink": link a receipt to an existing expense. */
export function submitReceiptLink(form, ctx) {
  const receiptId = form.get('rid');
  const entryId = form.get('entry');
  if (!entryId) return { error: 'Kies eerst een uitgave.' };
  return linkReceipt(ctx.data, receiptId, entryId) ? { message: 'Bon gekoppeld aan de uitgave' } : { error: 'Koppelen lukte niet.' };
}

/** Form "rbook": book the receipt as a new expense and link it. */
export function submitReceiptBook(form, ctx) {
  const { data } = ctx;
  const receiptId = form.get('rid');
  const date = form.get('date');
  const amount = parseMoney(form.get('amount'));
  if (!data.receipts.some((r) => r.id === receiptId)) return { error: 'Deze bon bestaat niet meer.' };
  if (!isValidIso(date)) return { error: 'Kies een datum.' };
  if (Number.isNaN(amount) || amount <= 0) return { error: 'Vul het bedrag in van de bon, bijvoorbeeld 14,64.' };
  if (form.get('party') === '') return { error: 'Vul in van wie je deze bon kreeg.' };
  const entry = {
    id: newId(),
    type: 'exp',
    date,
    party: form.get('party'),
    desc: form.get('desc'),
    amount,
    vatRate: data.company.kor ? 0 : 21,
    cat: form.get('cat') || 'Overig',
    bizPct: 100,
    receipt: true,
    createdAt: nowMs(),
    x: {},
  };
  data.entries.push(entry);
  linkReceipt(data, receiptId, entry.id);
  state.year = Number(date.slice(0, 4)) || state.year;
  return { message: data.company.kor ? 'Uitgave geboekt' : 'Uitgave geboekt met 21% btw. Pas het tarief aan bij Uitgaven als dat anders is.' };
}
