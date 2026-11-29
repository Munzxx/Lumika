// Entry point. The modules must be registered before anything reads the data.
import './modules/index.js';
import { boot } from './ui/boot.js';

boot();
