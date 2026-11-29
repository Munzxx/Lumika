// Registers all modules, in menu order. Import this file once at start (main.js and unit tests).

import { registerModule } from './registry.js';
import { transport } from './transport/index.js';
import { uren } from './uren/index.js';
import { verhuur } from './verhuur/index.js';
import { webshop } from './webshop/index.js';

for (const mod of [uren, webshop, verhuur, transport]) registerModule(mod);
