import { describe, expect, it } from 'vitest';

import type { RequestBrief, RequestsOrder } from './commands';
import {
  buildTree, compactFolder, flattenFolders, folderMoveRefusal, folderOfId, idAfterFolderRename, isOrderNoop, isValidFolder, normalizeOrder, orderOf,
  placeFolder, placeRequest, slugFolder,
} from './requests-organize';

const brief = (id: string): RequestBrief => ({ id, name: id, method: 'GET', url: '/', transport: 'auto', summary: id });
const briefs = ['ping', 'orders/b', 'orders/a', 'zeta/x'].map(brief);

describe('slugFolder', () => {
  it('lowercases and keeps what Rust takes', () => {
    expect(slugFolder('My Folder_2!')).toBe('my-folder-2');
    expect(isValidFolder('my-folder-2')).toBe(true);
    expect(isValidFolder('')).toBe(false);
    expect(isValidFolder('a/b')).toBe(false);
    expect(isValidFolder('-a')).toBe(false);
    expect(isValidFolder('a-')).toBe(false);
  });
});

describe('buildTree', () => {
  const paths = (n: ReturnType<typeof buildTree>) => flattenFolders(n);

  it('falls back to A to Z without a saved order', () => {
    const t = buildTree(briefs, null);
    expect(t.items.map((r) => r.id)).toEqual(['ping']);
    expect(t.children.map((c) => c.path)).toEqual(['orders', 'zeta']);
    expect(t.children[0].items.map((r) => r.id)).toEqual(['orders/a', 'orders/b']);
  });

  it('follows the saved order, keeps empty folders and puts unknown requests last', () => {
    const order: RequestsOrder = { version: 1, folders: ['zeta', 'empty', 'orders'], items: { orders: ['orders/b'] } };
    const t = buildTree(briefs, order);
    expect(t.children.map((c) => c.path)).toEqual(['zeta', 'empty', 'orders']);
    expect(t.children[2].items.map((r) => r.id)).toEqual(['orders/b', 'orders/a']);
  });

  it('nests folders from ids and from the saved order, parents implied', () => {
    const list = ['ping', 'orders/list', 'orders/admin/purge', 'orders/admin/audit/log', 'orders/admin/audit/deep/x'].map(brief);
    const order: RequestsOrder = { version: 1, folders: ['orders', 'orders/archive', 'orders/admin', 'orders/admin/audit'], items: {} };
    const t = buildTree(list, order);
    // `orders/admin/audit/deep` is a fourth level: Rust ignores it, so does the tree.
    expect(paths(t)).toEqual(['orders', 'orders/archive', 'orders/admin', 'orders/admin/audit']);
    const orders = t.children[0];
    expect(orders.depth).toBe(1);
    expect(orders.children.map((c) => [c.name, c.depth])).toEqual([['archive', 2], ['admin', 2]]);
    expect(orders.children[1].children[0].depth).toBe(3);
    expect(orders.items.map((r) => r.id)).toEqual(['orders/list']);
  });

  it('counts the whole subtree and orders siblings only among themselves', () => {
    const list = ['a/x', 'a/b/y', 'a/b/c/z', 'q/w'].map(brief);
    const t = buildTree(list, { version: 1, folders: ['q', 'a', 'a/b/c', 'a/b'], items: {} });
    expect(t.children.map((c) => [c.path, c.count])).toEqual([['q', 1], ['a', 3]]);
    const a = t.children[1];
    expect(a.children.map((c) => [c.path, c.count])).toEqual([['a/b', 2]]);
    expect(a.children[0].children.map((c) => [c.path, c.count])).toEqual([['a/b/c', 1]]);
  });

  it('hides empty folders and non-matching ones while filtering, but keeps the path to a match', () => {
    const order: RequestsOrder = { version: 1, folders: ['empty', 'orders'], items: {} };
    expect(buildTree(briefs, order, 'orders/a').children.map((c) => c.path)).toEqual(['orders']);
    const deep = buildTree(['a/b/c/x', 'a/y'].map(brief), null, 'a/b/c/x');
    expect(paths(deep)).toEqual(['a', 'a/b', 'a/b/c']);
    expect(deep.children[0].count).toBe(2);
  });
});

describe('moving folders', () => {
  const folders = ['a', 'a/b', 'a/b/c', 'x', 'x/y', 'z'];

  it('refuses into itself, into a descendant, too deep and a name collision', () => {
    expect(folderMoveRefusal('a', 'a', folders)).toBe('self');
    expect(folderMoveRefusal('a', 'a/b', folders)).toBe('self');
    // a has a subtree of height 3: it fits only at the top level.
    expect(folderMoveRefusal('a', 'x', folders)).toBe('depth');
    expect(folderMoveRefusal('x', 'a/b', folders)).toBe('depth');
    expect(folderMoveRefusal('z', 'a/b/c', folders)).toBe('depth');
    expect(folderMoveRefusal('x/y', 'a', folders)).toBeNull();
    expect(folderMoveRefusal('x', 'a', folders)).toBeNull();
    expect(folderMoveRefusal('a/b', 'x', folders)).toBeNull();
    expect(folderMoveRefusal('a/b', 'x/y', folders)).toBe('depth');
    expect(folderMoveRefusal('x/y', '', folders)).toBeNull();
    expect(folderMoveRefusal('z', 'x', [...folders, 'x/z'])).toBe('exists');
  });

  it('treats a move to the current parent as a no-op', () => {
    expect(folderMoveRefusal('x/y', 'x', folders)).toBe('same');
    expect(folderMoveRefusal('z', '', folders)).toBe('same');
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

  it('placeFolder moves a folder with its subfolders and stays among its siblings', () => {
    const o: RequestsOrder = { version: 1, folders: ['a', 'a/b', 'a/b/c', 'a/d', 'e', 'e/f'], items: {} };
    expect(placeFolder(o, 'a', null).folders).toEqual(['e', 'e/f', 'a', 'a/b', 'a/b/c', 'a/d']);
    expect(placeFolder(o, 'a/d', 'a/b').folders).toEqual(['a', 'a/d', 'a/b', 'a/b/c', 'e', 'e/f']);
    expect(placeFolder(o, 'a/b', null).folders).toEqual(['a', 'a/d', 'a/b', 'a/b/c', 'e', 'e/f']);
    expect(placeFolder(o, 'e', 'a').folders).toEqual(['e', 'e/f', 'a', 'a/b', 'a/b/c', 'a/d']);
  });

  it('orderOf lists every folder path, parents first, with items per path', () => {
    const list = ['p', 'a/x', 'a/b/y', 'a/b/c/z'].map(brief);
    expect(orderOf(list, null)).toEqual({
      version: 1, folders: ['a', 'a/b', 'a/b/c'], items: { '': ['p'], a: ['a/x'], 'a/b': ['a/b/y'], 'a/b/c': ['a/b/c/z'] },
    });
  });
});

describe('ids and answers', () => {
  it('follows a folder rename or move, with the subtree', () => {
    expect(idAfterFolderRename('orders/a', 'orders', 'sales')).toBe('sales/a');
    expect(idAfterFolderRename('orders/admin/a', 'orders', 'sales/orders')).toBe('sales/orders/admin/a');
    expect(idAfterFolderRename('orders-old/a', 'orders', 'sales')).toBe('orders-old/a');
    expect(idAfterFolderRename('ping', 'orders', 'sales')).toBe('ping');
  });
  it('splits an id at the last slash and shows the last folder compactly', () => {
    expect(folderOfId('a/b/c/name')).toBe('a/b/c');
    expect(compactFolder('a/b/c/name')).toBe('…/c');
    expect(compactFolder('a/name')).toBe('a');
    expect(compactFolder('name')).toBe('');
  });
  it('treats a malformed order answer as none', () => {
    expect(normalizeOrder(null)).toBeNull();
    expect(normalizeOrder({ folders: 'x' })).toBeNull();
    expect(normalizeOrder({ version: 1, folders: ['a'], items: { '': ['p', 3] } })).toEqual({ version: 1, folders: ['a'], items: { '': ['p'] } });
  });
});

describe('isOrderNoop', () => {
  const ids = ['a', 'b', 'c'];
  it('is a no-op on its own row and right after the row above', () => {
    expect(isOrderNoop(ids, 'b', 'b')).toBe(true);
    expect(isOrderNoop(ids, 'b', 'c')).toBe(true);
    expect(isOrderNoop(ids, 'c', null)).toBe(true);
  });
  it('is not a no-op when the position changes or the id is elsewhere', () => {
    expect(isOrderNoop(ids, 'b', 'a')).toBe(false);
    expect(isOrderNoop(ids, 'a', null)).toBe(false);
    expect(isOrderNoop(ids, 'z', null)).toBe(false);
  });
});
