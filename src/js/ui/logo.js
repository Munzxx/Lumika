// The logo for the invoices: chosen in Instellingen, shrunk to a small JPEG and kept in the company data.

import { PhotoError, shrinkLogo } from '../core/image.js';
import { store } from '../store/instance.js';
import { finish } from './submit.js';
import { toast } from './toast.js';

/** Called with the file the person chose. */
export async function chooseLogo(file) {
  try {
    const logo = await shrinkLogo(file);
    store.data.company.logo = logo;
    finish('Logo opgeslagen');
  } catch (error) {
    toast(error instanceof PhotoError ? error.message : 'Het logo kon niet worden opgeslagen');
  }
}

export const LOGO_ACTIONS = {
  'logo-del': () => {
    store.data.company.logo = '';
    finish('Logo verwijderd');
  },
};
