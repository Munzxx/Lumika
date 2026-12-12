import { yearOf } from '../../core/dates.js';
import { esc } from '../../core/escape.js';
import { formatMoney, sumOf } from '../../core/money.js';
import { expenseAmounts, saleAmounts } from '../../domain/vat.js';
import { acts, emptyRow, findEdit, formActions, head, opt, selectField, textField } from '../components/html.js';

const TYPE_LABELS = { klant: 'Klant', leverancier: 'Leverancier', beide: 'Beide' };

export function viewContacts(ctx) {
  const { data, kor, year } = ctx;
  const edit = findEdit(ctx, data.contacts);
  const v = edit ?? { name: '', type: 'klant', kvk: '', btw: '', email: '', address: '', city: '', note: '' };
  const form = `<form class="form" data-form="contact" novalidate>
    ${textField('Naam', 'name', v.name, { span2: true })}
    ${selectField('Soort', 'type', opt(Object.entries(TYPE_LABELS), v.type))}
    ${textField('Adres', 'address', v.address ?? '')}${textField('Postcode en plaats', 'city', v.city ?? '')}
    ${textField('KvK-nummer', 'kvk', v.kvk)}${textField('Btw-nummer', 'btw', v.btw)}${textField('E-mail', 'email', v.email)}
    ${textField('Notitie', 'note', v.note, { span2: true })}${formActions(ctx, 'Toevoegen')}</form>`;

  const rows = data.contacts.length
    ? data.contacts
        .slice()
        .sort((a, b) => a.name.localeCompare(b.name, 'nl'))
        .map((c) => {
          const lower = c.name.toLowerCase();
          const sameParty = (e) => e.party.toLowerCase() === lower && yearOf(e.date) === year;
          const sold = sumOf(data.entries.filter((e) => e.type === 'inc' && sameParty(e)), (e) => saleAmounts(e, kor).net);
          const bought = sumOf(data.entries.filter((e) => e.type === 'exp' && sameParty(e)), (e) => expenseAmounts(e, kor).gross);
          const details = [[c.address, c.city].filter(Boolean).join(', '), c.kvk && `KvK ${c.kvk}`, c.btw && `Btw ${c.btw}`, c.email].filter(Boolean).join(' · ');
          return `<tr><td>${esc(c.name)}${c.note ? `<span class="sub">${esc(c.note)}</span>` : ''}</td><td class="d">${TYPE_LABELS[c.type]}</td><td class="d">${esc(details)}</td><td class="n">${sold ? formatMoney(sold) : ''}</td><td class="n">${bought ? formatMoney(bought) : ''}</td><td class="act">${acts(ctx, c.id)}</td></tr>`;
        })
        .join('')
    : emptyRow(6, 'Nog geen contacten. Ze komen vanzelf bij je boekingen te staan, of voeg ze hierboven toe.');
  return `${head(ctx, 'Contacten', true)}${form}<div class="tablewrap"><table><thead><tr><th>Naam</th><th>Soort</th><th>Gegevens</th><th class="n">Verkocht ${year}</th><th class="n">Ingekocht ${year}</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`;
}
