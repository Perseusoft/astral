import { createStore, produce } from 'solid-js/store';

export interface CartItem {
  id: string;
  productId: string;
  serviceId: string;
  shopName: string;
  name: string;
  price: number;
  currency: string;
  image: string;
  quantity: number;
  data: Record<string, unknown>;
}

export interface CartState {
  items: CartItem[];
  open: boolean;
}

function createCartStore() {
  const [state, setState] = createStore<CartState>({
    items: [],
    open: false,
  });

  function addToCart(product: Record<string, unknown>, serviceId: string, shopName: string) {
    const productId = String(product.id || product.sku || `${serviceId}-${Date.now()}`);
    const existing = state.items.find(i => i.productId === productId && i.serviceId === serviceId);

    if (existing) {
      setState('items', i => i.id === existing.id, 'quantity', q => q + 1);
      return;
    }

    const price = extractPrice(product.price);
    const currency = extractCurrency(product.price) || 'MXN';
    const name = String(product.title || product.name || product.label || 'Product');
    const images = product.images as unknown[] | undefined;
    const image = String(product.thumbnail_url || product.image_url || product.cover_url || (images && images[0]) || '');

    const item: CartItem = {
      id: `cart-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      productId,
      serviceId,
      shopName,
      name,
      price,
      currency,
      image,
      quantity: 1,
      data: product,
    };

    setState('items', prev => [...prev, item]);
  }

  function removeFromCart(itemId: string) {
    setState('items', prev => prev.filter(i => i.id !== itemId));
  }

  function updateQuantity(itemId: string, qty: number) {
    if (qty <= 0) {
      removeFromCart(itemId);
      return;
    }
    setState('items', i => i.id === itemId, 'quantity', qty);
  }

  function clearCart() {
    setState('items', []);
  }

  function toggleCart() {
    setState('open', o => !o);
  }

  function setOpen(open: boolean) {
    setState('open', open);
  }

  return {
    get items() { return state.items; },
    get open() { return state.open; },
    get count() { return state.items.reduce((s, i) => s + i.quantity, 0); },
    get total() { return state.items.reduce((s, i) => s + i.price * i.quantity, 0); },
    get byShop() {
      const groups: Record<string, { shopName: string; serviceId: string; items: CartItem[]; total: number }> = {};
      for (const item of state.items) {
        if (!groups[item.serviceId]) {
          groups[item.serviceId] = { shopName: item.shopName, serviceId: item.serviceId, items: [], total: 0 };
        }
        groups[item.serviceId].items.push(item);
        groups[item.serviceId].total += item.price * item.quantity;
      }
      return Object.values(groups);
    },
    addToCart,
    removeFromCart,
    updateQuantity,
    clearCart,
    toggleCart,
    setOpen,
  };
}

function extractPrice(v: unknown): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'object' && v !== null) {
    const o = v as Record<string, unknown>;
    return Number(o.value ?? o.amount ?? 0) || 0;
  }
  return Number(v) || 0;
}

function extractCurrency(v: unknown): string {
  if (typeof v === 'object' && v !== null) {
    const o = v as Record<string, unknown>;
    return String(o.currency || 'MXN');
  }
  return 'MXN';
}

export const cartStore = createCartStore();
