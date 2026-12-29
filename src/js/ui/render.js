import { esc } from '../core/escape.js';
import { enabledModules } from '../modules/registry.js';
import { store } from '../store/instance.js';
import { updatePreview, syncRecurringKind } from './preview.js';
import { buildContext } from './context.js';
import { $, $$ } from './dom.js';
import { state } from './state.js';
import { chipHtml, syncBanners } from './sync.js';
import { viewAssistant } from './views/ai.js';
import { viewContacts } from './views/contacts.js';
import { hydratePhotos } from './photo-dom.js';
import { viewExpenses } from './views/expenses.js';
import { viewImport } from './views/import.js';
import { viewInvoice, viewInvoiceForm } from './views/invoice.js';
import { viewBank } from './views/bank-page.js';
import { viewDashboard } from './views/dashboard.js';
import { viewBalans, viewBeginbalans, viewResultaat } from './views/reports.js';
import { sheet, tabbar } from './views/phone-nav.js';
import { mainMenu, topRight } from './views/topbar.js';
import { viewPrive } from './views/prive.js';
import { lightbox, viewReceipts } from './views/receipts.js';
import { viewRecurring } from './views/recurring.js';
import { viewSales } from './views/sales.js';
import { viewSettings } from './views/settings.js';
import { viewWelcome } from './views/welcome.js';

const CORE_VIEWS = {
  overzicht: viewDashboard,
  verkoop: viewSales,
  factuur: viewInvoiceForm,
  factuurweergave: viewInvoice,
  uitgaven: viewExpenses,
  bonnen: viewReceipts,
  terugkerend: viewRecurring,
  prive: viewPrive,
  bank: viewBank,
  import: viewImport,
  assistent: viewAssistant,
  resultaat: viewResultaat,
  balans: viewBalans,
  beginbalans: viewBeginbalans,
  contacten: viewContacts,
  instellingen: viewSettings,
};
const moduleForRoute = (data, route) => enabledModules(data).find((m) => m.nav?.id === route);

/** A route is available when it is a core page or the page of an enabled module. */
export const isRouteAvailable = (data, route) => route in CORE_VIEWS || Boolean(moduleForRoute(data, route));

function renderNav(ctx) {
  $('#nav').innerHTML = mainMenu(ctx);
  $('#topright').innerHTML = topRight(ctx);
}

function renderBanner(ctx) {
  let html = syncBanners();
  if (state.corrupt) {
    html += '<div class="banner warn" role="alert"><span>Je opgeslagen gegevens konden niet worden gelezen. Er is een kopie bewaard in deze browser en Lumika is leeg gestart. Heb je een back-up, zet die dan terug.</span><button class="btn ghost" type="button" data-act="corrupt-ok">Begrepen</button></div>';
  }
  if (store.mode === 'browser' && !store.persistent) {
    html += '<div class="banner warn" role="status"><span>Je browser bewaart hier geen gegevens, bijvoorbeeld in een privévenster. Maak regelmatig een back-up, anders ben je alles kwijt zodra je het tabblad sluit.</span></div>';
  }
  if (ctx.data.setup && ctx.data.demo) {
    const confirm =
      store.mode === 'memory'
        ? '<button class="btn ghost" type="button" data-act="demo-leave">Stoppen en een kluis kiezen</button>'
        : state.confirm === 'demo'
        ? '<span class="btnrow"><button class="btn danger" type="button" data-act="demo-yes">Ja, wis en begin zelf</button><button class="btn ghost" type="button" data-act="del-no">Nee</button></span>'
        : '<button class="btn ghost" type="button" data-act="demo-clear">Wis voorbeeldgegevens en begin zelf</button>';
    html += `<div class="banner info" role="status"><span>Je bekijkt voorbeeldgegevens van een fictief bedrijf.</span>${confirm}</div>`;
  }
  if (state.held.length) {
    const names = state.held
      .map((h) => {
        const item = ctx.data.recurring.find((r) => r.id === h.id);
        return `${esc(item?.party || item?.desc || 'Terugkerende boeking')} (${h.count})`;
      })
      .join(', ');
    html += `<div class="banner warn" role="alert"><span>Er wachten veel boekingen om aangemaakt te worden: ${names}. Wil je ze nu aanmaken?</span><span class="btnrow"><button class="btn" type="button" data-act="held-yes">Boekingen aanmaken</button><button class="btn ghost" type="button" data-act="held-no">Later</button></span></div>`;
  }
  if (state.pending) {
    html += `<div class="banner warn" role="alert"><span>${esc(state.pending.message)}</span><span class="btnrow"><button class="btn" type="button" data-act="pending-yes">Ja, doorgaan</button><button class="btn ghost" type="button" data-act="pending-no">Annuleren</button></span></div>`;
  }
  $('#banner').innerHTML = html;
}

function renderPhoneNav(ctx) {
  $('#tabbar').innerHTML = tabbar(ctx);
  $('#sheet').innerHTML = sheet(ctx);
}

/** Redraws only the banners and the saving chip, so a background save never disturbs what is being typed. */
export function refreshStatus() {
  renderBanner(buildContext());
  const chip = document.getElementById('syncchip');
  if (chip) chip.outerHTML = chipHtml();
}

export function render() {
  const ctx = buildContext();
  $('#app').classList.toggle('welcome-mode', !ctx.data.setup);
  if (!ctx.data.setup) {
    $('#view').innerHTML = viewWelcome();
    renderBanner(ctx);
    return;
  }
  if (!isRouteAvailable(ctx.data, state.route)) state.route = 'overzicht';
  renderNav(ctx);
  renderPhoneNav(ctx);
  renderBanner(ctx);
  $('#dl-party').innerHTML = ctx.data.contacts.map((c) => `<option value="${esc(c.name)}">`).join('');
  const owner = CORE_VIEWS[state.route] ? null : moduleForRoute(ctx.data, state.route);
  $('#view').innerHTML = (owner ? owner.view(ctx) : CORE_VIEWS[state.route](ctx)) + lightbox(ctx);
  hydratePhotos();
  for (const form of $$('#view form[data-preview]')) updatePreview(form);
  for (const form of $$('#view form[data-form=rec]')) syncRecurringKind(form);
  document.title = `Lumika${ctx.data.company.name ? ` · ${ctx.data.company.name}` : ''}`;
  if (state.edit) $('#view form.form')?.scrollIntoView?.({ block: 'center' });
  // On a phone the period chips scroll sideways: keep the chosen one in view.
  $('#view .repsel [aria-pressed=true]')?.scrollIntoView?.({ inline: 'center', block: 'nearest' });
}
