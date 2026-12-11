import { describe, expect, it } from 'vitest';

import type { RequestBrief, RequestsOrder } from './commands';
import {
  arrangeList, idAfterFolderRename, isValidFolder, normalizeOrder, orderOf, placeFolder, placeRequest, slugFolder,
} from './requests-organize';

const brief = (id: string): RequestBrief => ({ id, name: id, method: 'GET', url: '/', transport: 'auto', summary: id });
const briefs = ['ping', 'orders/b', 'orders/a', 'zeta/x'].map(brief);

describe('slugFolder', () => {
  it('lowercases and keeps what Rust takes', () => {
    expect(slugFolder('My Folder_2!')).toBe('my-folder-2');
    expect(isValidFolder('my-folder-2')).toBe(true);
    expect(isValidFolder('')).toBe(false);
    expect(isValidFolder('a/b')).toBe(false);
  });
});

describe('arrangeList', () => {
  it('falls back to A to Z without a saved order', () => {
    const g = arrangeList(briefs, null);
    expect(g.map((x) => x.folder)).toEqual(['', 'orders', 'zeta']);
    expect(g[1].items.map((r) => r.id)).toEqual(['orders/a', 'orders/b']);
  });

  it('follows the saved order, keeps empty folders and puts unknown requests last', () => {
    const order: RequestsOrder = { version: 1, folders: ['zeta', 'empty', 'orders'], items: { orders: ['orders/b'] } };
    const g = arrangeList(briefs, order);
    expect(g.map((x) => x.folder)).toEqual(['', 'zeta', 'empty', 'orders']);
    expect(g[3].items.map((r) => r.id)).toEqual(['orders/b', 'orders/a']);
  });

  it('hides empty folders and non-matching ones while filtering', () => {
    const order: RequestsOrder = { version: 1, folders: ['empty', 'orders'], items: {} };
    expect(arrangeList(briefs, order, 'orders/a').map((x) => x.folder)).toEqual(['orders']);
  });
});

describe('order edits', () => {
  const order = orderOf(briefs, { version: 1, folders: ['orders', 'zeta'], items: { orders: ['orders/a', 'orders/b'] } });

  it('orderOf is the whole order as shown', () => {
    expect(order).toEqual({ version: 1, folders: ['orders', 'zeta'], items: { '': ['ping'], orders: ['orders/a', 'orders/b'], zeta: ['zeta/x'] } });
  });

  it('placeRequest moves an id before another or last, never twice', () => {
    expect(placeRequest(order, 'orders/b', 'orders', 'orders/a').items.orders).toEqual(['orders/b', 'orders/a']);
    expect(placeRequest(order, 'ping', 'zeta', null).items).toEqual({ '': [], orders: ['orders/a', 'orders/b'], zeta: ['zeta/x', 'ping'] });
    expect(placeRequest(order, 'orders/a', 'orders', null).items.orders).toEqual(['orders/b', 'orders/a']);
  });

  it('placeFolder reorders folders', () => {
    expect(placeFolder(order, 'zeta', 'orders').folders).toEqual(['zeta', 'orders']);
    expect(placeFolder(order, 'orders', null).folders).toEqual(['zeta', 'orders']);
  });
});

describe('ids and answers', () => {
  it('follows a folder rename', () => {
    expect(idAfterFolderRename('orders/a', 'orders', 'sales')).toBe('sales/a');
    expect(idAfterFolderRename('ping', 'orders', 'sales')).toBe('ping');
  });
  it('treats a malformed order answer as none', () => {
    expect(normalizeOrder(null)).toBeNull();
    expect(normalizeOrder({ folders: 'x' })).toBeNull();
    expect(normalizeOrder({ version: 1, folders: ['a'], items: { '': ['p', 3] } })).toEqual({ version: 1, folders: ['a'], items: { '': ['p'] } });
  });
});
