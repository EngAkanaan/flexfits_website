
export enum Category {
  SHOES = 'Shoes',
  TOPS = 'Tops',
  PANTS = 'Pants',
  SOCKS = 'Socks',
  UNDERWEAR = 'Underwear',
  ACCESSORIES = 'Accessories'
}

export type ProductGender = 'Men' | 'Women' | 'Unisex';

/**Per-size stock tracking: stock=original amount (fixed), left=currently available, sold=total sold */
export interface ProductSizeStock {
  size: string;
  stock: number; // Original amount added for this size (never changes)
  left: number;  // Currently available for this size (decreases with orders)
  sold: number;  // Total sold for this size (increases with orders)
}

export interface Product {
  Product_ID: string;
  name: string;
  brandName: string;
  productName: string;
  gender: ProductGender;
  category: Category;
  type: string;
  price: number;
  cost: number;
  initialStock: number; // Original quantity added
  pieces: number;       // Items Left
  sold: number;         // Items Sold
  sizes: string[];
  sizeStock?: ProductSizeStock[];
  image: string;
  images?: string[];
  isAuthentic: boolean;
  status?: string;      // Product status (Active, Discontinued, etc.)
  originalPrice?: number;
  onSale?: boolean;
  /** Canonical list (lowercase tokens), synced with Supabase `colors` text[] */
  colors?: string[];
  /** Legacy comma-separated string; prefer `colors` */
  color?: string;
  createdAt?: string;
  /** Tag ids assigned via the admin Tags manager (many-to-many through `product_tags`). */
  tagIds?: string[];
  /** Shop text for the product page (from the sheet's description column or the admin form). */
  description?: string;
}

export interface Order {
  id: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  governorate: string;
  district: string;
  village: string;
  addressDetails: string;
  items: { productId: string; productName: string; quantity: number; size: string; price: number; reservationId?: string }[];
  total: number;
  /** Delivery charge included in total; 0 = free/hand delivery. Absent on orders saved before the fee became editable. */
  deliveryFee?: number;
  status: 'pending' | 'dispatched' | 'delivered' | 'canceled';
  date: string;
}

/** Store-wide delivery pricing, editable from the admin panel (store_settings table). */
export interface DeliverySettings {
  /** Standard delivery charge applied at checkout. */
  deliveryFee: number;
  /** Items subtotal at/above which delivery is free. null = promo off, 0 = always free. */
  freeDeliveryThreshold: number | null;
}

export interface CartItem extends Product {
  quantity: number;
  selectedSize: string;
  reservationId?: string;
  reservedAt?: string;
  expiresAt?: string;
}

export interface StockReservation {
  id: string;
  productId: string;
  size: string;
  quantity: number;
  sessionId: string;
  status: 'active' | 'confirmed' | 'released';
  reservedAt: string;
  expiresAt: string;
  orderId?: string | null;
}

export interface FinancialMetric {
  productId: string;
  productName: string;
  itemsSold: number;
  itemPrice: number;
  itemCost: number;
  revenue: number;
  netProfit: number;
  calculatedAt: string;
}

export interface FinancialTotals {
  totalRevenue: number;
  totalNetProfit: number;
  calculatedAt: string;
}

export type View = 'home' | 'shop' | 'product' | 'admin' | 'cart' | 'checkout' | '3d';

export interface Announcement {
  id: string;
  text: string;
  linkUrl?: string | null;
  isActive: boolean;
  sortOrder: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface HeroSlide {
  id: string;
  title?: string | null;
  subtitle?: string | null;
  desktopImageUrl: string;
  mobileImageUrl?: string | null;
  buttonText?: string | null;
  buttonLink?: string | null;
  isActive: boolean;
  sortOrder: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface HomepageSectionSetting {
  id: string;
  sectionKey: string;
  title: string;
  subtitle?: string | null;
  isVisible: boolean;
  sortOrder: number;
  /** When set, this section shows every product carrying this tag instead of its built-in sectionKey behavior. */
  tagId?: string | null;
  /** Extra options for first-page sections (landing_*): source, category, filters, how many. */
  settings?: Record<string, any>;
  createdAt?: string;
  updatedAt?: string;
}

export interface Tag {
  id: string;
  name: string;
  slug: string;
  createdAt?: string;
}
