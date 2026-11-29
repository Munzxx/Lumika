import { browserStorage, createStore } from './store.js';

/** The one store the running app uses. Tests build their own with createStore(). */
export const store = createStore(browserStorage());
