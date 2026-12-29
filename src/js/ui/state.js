import { today } from '../core/clock.js';
import { yearOf } from '../core/dates.js';

/** Interface state that is not stored: current page, year, what is being edited or confirmed. */
export const state = {
  route: 'overzicht',
  param: '', // what follows the slash in the address (#factuur/ID): the item a page is about
  year: yearOf(today()),
  edit: null, // id of the item loaded into a form
  confirm: null, // id (or keyword) of a delete that waits for "Ja"
  filter: 'all', // sales list filter: all | open (not paid) | late | paid
  selected: [], // sales page: ids of the ticked sales
  selConfirm: false, // sales page: the delete of the ticked sales waits for "Ja"
  restore: null, // parsed backup waiting for confirmation
  held: [], // recurring items with many waiting bookings, waiting for confirmation
  pending: null, // {message, apply} from a form that asks for confirmation
  corrupt: false, // stored data could not be read at start
  rolledBack: false, // the vault is an older copy than this device saw before (see vault-store.js)
  newRecovery: '', // a new recovery key that is shown once in the settings
  expFilter: 'all', // expenses page: all | nobon
  sheet: null, // phone: which bottom sheet is open ('add' or 'more')
  receiptFilter: 'open', // receipts page: open | linked | all
  receiptEntry: '', // receipts page: only the receipts of this expense
  lightbox: null, // id of the receipt whose photo is shown large
  restorePhotos: null, // photos of the backup waiting for confirmation (receipt id to data URL)
  bank: null, // import page: state of the bank link (see ui/bank.js); never stored
  moneybird: null, // import page: state of the Moneybird load (see ui/moneybird.js); never stored, the token is not in it
  ai: null, // assistant page: model choice, status, proposals and answer (see ui/ai.js); lives in memory only
  importer: null, // import page: files read so far, the person's choices (see views/import.js); lives in memory only
  widgetsOpen: false, // dashboard: the panel to choose widgets is open
  tx: { q: '', period: 'all', from: '', to: '', status: 'all', min: '', max: '', limit: 100, modal: null }, // bank page: filters and the open link window
  report: { kind: 'month', sel: -1, closed: new Set(['equity']), compare: false }, // reports: period kind, chosen period on a phone (-1 = automatic), collapsed groups, comparison with last year
  mail: null, // the window to mail an invoice ({id, to, subject, body, busy, error, queue, position, total, sent}); lives in memory only
  toastTimer: 0,
};

export function resetTransient() {
  state.edit = null;
  state.confirm = null;
  state.restore = null;
  state.restorePhotos = null;
  state.lightbox = null;
  state.sheet = null;
  state.pending = null;
  state.tx.modal = null;
  state.mail = null;
  state.selected = [];
  state.selConfirm = false;
}
