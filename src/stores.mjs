/**
 * Store registry.
 *
 * Two families of backend:
 *  - woolworths: a GraphQL proxy at /api/graphql (no auth required).
 *  - foodstuffs: New World + PAK'nSAVE share an "edge" API that sits behind a
 *    JWT issued to the browser as the `fs-user-token` cookie.
 */
export const STORES = {
  pns: {
    id: 'pns',
    name: "PAK'nSAVE",
    family: 'foodstuffs',
    website: 'https://www.paknsave.co.nz',
    api: 'https://api-prod.paknsave.co.nz',
    banner: 'PNS',
  },
  nw: {
    id: 'nw',
    name: 'New World',
    family: 'foodstuffs',
    website: 'https://www.newworld.co.nz',
    api: 'https://api-prod.newworld.co.nz',
    banner: 'MNW',
  },
  ww: {
    id: 'ww',
    name: 'Woolworths',
    family: 'woolworths',
    website: 'https://www.woolworths.co.nz',
    api: 'https://www.woolworths.co.nz',
    banner: 'WOW',
  },
};

export const STORE_IDS = Object.keys(STORES);
export const DEFAULT_STORE_IDS = ['pns', 'nw', 'ww'];
