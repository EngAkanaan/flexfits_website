// Database service layer for Supabase operations
// This will replace localStorage with real database calls

import { supabase } from './supabase';
import { applyProductPhotoOverrides } from './productPhotos';
import { Product, ProductGender, ProductSizeStock, Order, DeliverySettings, FinancialMetric, FinancialTotals, StockReservation, Announcement, HeroSlide, HomepageSectionSetting, Tag } from '../types';

const ADMIN_NOTIFICATION_EMAIL = 'flexfitslebanon@gmail.com';
const SITE_URL = String(
  import.meta.env.VITE_SITE_URL ||
  (typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000')
).trim();
const DEFAULT_PRODUCT_IMAGE = '/flex-logo-bbg.JPG';
const PRODUCT_IMAGE_BUCKET = String(import.meta.env.VITE_SUPABASE_PRODUCT_IMAGE_BUCKET || 'product-images').trim() || 'product-images';
const THEME_IMAGE_BUCKET = String(import.meta.env.VITE_SUPABASE_THEME_IMAGE_BUCKET || 'theme-images').trim() || 'theme-images';
const MAX_UPLOAD_IMAGE_BYTES = 50 * 1024 * 1024;
const MAX_THEME_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_UPLOAD_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const RESERVATION_TTL_SECONDS = 10 * 60;
const RESERVATION_SESSION_STORAGE_KEY = 'flex_reservation_session_id';
const LOCAL_RESERVATION_STORAGE_KEY = 'flex_stock_reservations_local';

type EmailOrderItem = {
  productId: string;
  productName: string;
  quantity: number;
  size: string;
  price: number;
  image?: string;
};

type EmailLogStatus = 'success' | 'failed' | 'fallback-unknown';

type EmailDeliveryLog = {
  id: string;
  ts: string;
  event: 'order_created_admin' | 'order_received_customer' | 'order_dispatched_customer' | 'order_canceled_customer';
  toEmail: string;
  subject: string;
  orderId: string;
  status: EmailLogStatus;
  stage: 'primary' | 'fallback';
  detail: string;
};

const EMAIL_LOG_STORAGE_KEY = 'flex_email_delivery_logs';

function pushEmailLog(entry: EmailDeliveryLog): void {
  try {
    const existingRaw = localStorage.getItem(EMAIL_LOG_STORAGE_KEY);
    const existing = existingRaw ? (JSON.parse(existingRaw) as EmailDeliveryLog[]) : [];
    const next = [entry, ...existing].slice(0, 80);
    localStorage.setItem(EMAIL_LOG_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore localStorage failures silently to avoid breaking order flow.
  }

  const prefix = `[email:${entry.status}] ${entry.event} -> ${entry.toEmail}`;
  if (entry.status === 'failed') {
    console.error(prefix, entry.detail, { orderId: entry.orderId, id: entry.id });
  } else {
    console.info(prefix, entry.detail, { orderId: entry.orderId, id: entry.id });
  }
}

function formatMoney(value: number): string {
  return `$${Math.max(0, Number(value || 0)).toFixed(2)}`;
}

export function normalizeOrderStatus(value: unknown): Order['status'] {
  const normalized = String(value || '').trim().toLowerCase();
  if (normalized === 'dispatched' || normalized === 'shipped') return 'dispatched';
  if (normalized === 'canceled' || normalized === 'cancelled') return 'canceled';
  if (normalized === 'delivered') return 'delivered';
  return 'pending';
}

function persistOrderStatusForDatabase(value: unknown): string {
  const normalized = normalizeOrderStatus(value);
  if (normalized === 'dispatched') return 'shipped';
  if (normalized === 'canceled') return 'cancelled';
  return normalized;
}

const LOCAL_ORDER_NUMBER_SEQ_KEY = 'flex_order_number_seq';

export async function generateOrderId(): Promise<string> {
  if (!supabase) {
    const current = Math.max(100, Number(localStorage.getItem(LOCAL_ORDER_NUMBER_SEQ_KEY) || '100'));
    const next = current + 1;
    localStorage.setItem(LOCAL_ORDER_NUMBER_SEQ_KEY, String(next));
    return `ORD-${next}`;
  }

  const { data, error } = await supabase.rpc('generate_order_id');
  if (error || !data) {
    console.error('generate_order_id RPC failed, falling back to a timestamp-based id:', error);
    return `ORD-${Date.now()}`;
  }
  return String(data).trim();
}

function normalizeInventoryStatusToken(value: unknown): string {
  const normalized = String(value || '').trim().toLowerCase();
  return normalized;
}

function isManualMerchandisingStatus(value: unknown): boolean {
  const normalized = normalizeInventoryStatusToken(value);
  return normalized === 'discontinued' || normalized === 'coming soon';
}

function deriveAvailabilityStatusFromLeft(left: number): string {
  return left <= 0 ? 'Out of Stock' : 'Active';
}

function resolveNextProductStatus(currentStatus: unknown, left: number): string {
  if (isManualMerchandisingStatus(currentStatus)) {
    return String(currentStatus || '').trim();
  }
  return deriveAvailabilityStatusFromLeft(Math.max(0, Math.floor(Number(left || 0))));
}

function getSizeStockSummary(entries: ProductSizeStock[]): { totalStock: number; totalSold: number; totalLeft: number } {
  const totalStock = entries.reduce((sum, entry) => sum + Math.max(0, Math.floor(Number(entry.stock || 0))), 0);
  const totalSold = entries.reduce((sum, entry) => sum + Math.max(0, Math.floor(Number(entry.sold || 0))), 0);
  const totalLeft = entries.reduce((sum, entry) => sum + Math.max(0, Math.floor(Number(entry.left || 0))), 0);
  return { totalStock, totalSold, totalLeft };
}

function applyLocalProductStockDelta(product: Product, size: string, quantityDelta: number): Product {
  const normalizedSize = String(size || '').trim();
  const delta = Math.trunc(Number(quantityDelta));
  if (!normalizedSize || !Number.isFinite(delta) || delta === 0) return product;

  const sizeEntries = normalizeSizeStockFromRow({ size_stock: Array.isArray(product.sizeStock) ? product.sizeStock : [] });
  const hasSizeStock = sizeEntries.length > 0;

  if (hasSizeStock) {
    const matchIndex = sizeEntries.findIndex((entry) => String(entry.size || '').trim().toUpperCase() === normalizedSize.toUpperCase());
    if (matchIndex < 0) return product;

    const nextEntries = sizeEntries.map((entry, index) => {
      if (index !== matchIndex) return entry;
      const stock = Math.max(0, Math.floor(Number(entry.stock || 0)));
      const nextLeft = Math.max(0, Math.min(stock, Math.floor(Number(entry.left || 0)) + delta));
      return { ...entry, left: nextLeft };
    });

    const nextSummary = getSizeStockSummary(nextEntries);

    return {
      ...product,
      initialStock: nextSummary.totalStock,
      pieces: nextSummary.totalLeft,
      sold: nextSummary.totalSold,
      sizeStock: nextEntries,
      status: resolveNextProductStatus(product.status, nextSummary.totalLeft),
    };
  }

  const nextPieces = Math.max(0, Math.floor(Number(product.pieces || 0)) + delta);
  const nextSold = Math.max(0, Math.floor(Number(product.sold || 0)) - delta);

  return {
    ...product,
    pieces: nextPieces,
    sold: nextSold,
    status: resolveNextProductStatus(product.status, nextPieces),
  };
}

function normalizeLocalProductStockFromReservations(products: Product[], reservations: Array<{ productId: string; size: string; quantity: number }>): Product[] {
  const nextProducts: Product[] = products.map((product) => ({
    ...product,
    sizeStock: Array.isArray(product.sizeStock) ? product.sizeStock.map((entry) => ({ ...entry })) : product.sizeStock,
  }));
  for (const reservation of reservations) {
    const productIndex = nextProducts.findIndex((item) => String(item.Product_ID || '').trim() === String(reservation.productId || '').trim());
    if (productIndex < 0) continue;
    nextProducts[productIndex] = applyLocalProductStockDelta(nextProducts[productIndex], reservation.size, -Math.max(0, Math.floor(Number(reservation.quantity || 0))));
  }
  return nextProducts;
}

function escapeHtml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function redactSensitiveText(value: string): string {
  if (!value) return '';
  let safe = String(value);
  safe = safe.replace(/(secret=)[^&\s]*/gi, '$1[redacted]');
  safe = safe.replace(/("secret"\s*:\s*")[^"]*(")/gi, '$1[redacted]$2');
  return safe;
}

function classifyWebhookResponse(bodyText: string): { success: boolean; detail: string } {
  const raw = String(bodyText || '');
  const trimmed = raw.trim();

  if (!trimmed) {
    return {
      success: false,
      detail: 'Unexpected webhook response: [empty body]',
    };
  }

  let parsed: any = null;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    parsed = null;
  }

  if (parsed && parsed.ok === true) {
    return {
      success: true,
      detail: 'Form-encoded webhook POST succeeded (ok:true).',
    };
  }

  if (parsed && parsed.error) {
    return {
      success: false,
      detail: String(parsed.error),
    };
  }

  const normalized = trimmed.toLowerCase();
  const plainSuccessTokens = ['ok', 'success', 'sent', 'email sent'];
  if (plainSuccessTokens.includes(normalized)) {
    return {
      success: true,
      detail: `Form-encoded webhook POST succeeded (plain-text response: ${normalized}).`,
    };
  }

  // Some Apps Script deployments echo form data back as plain text on success.
  const looksLikeEchoedFormPayload = /(^|&)event=[^&]+(&|$)/i.test(trimmed) && /(^|&)toEmail=[^&]+(&|$)/i.test(trimmed);
  if (looksLikeEchoedFormPayload) {
    return {
      success: true,
      detail: 'Form-encoded webhook POST succeeded (Apps Script returned echoed form payload).',
    };
  }

  const safeSnippet = redactSensitiveText(trimmed).slice(0, 240);
  return {
    success: false,
    detail: `Unexpected webhook response: ${safeSnippet}`,
  };
}

function normalizeProductImage(value: any): string {
  const candidate = normalizeImageSourceToken(value);
  return candidate || DEFAULT_PRODUCT_IMAGE;
}

function isValidDataImageUrl(value: string): boolean {
  if (!/^data:image\//i.test(value)) return false;
  return /^data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=]+$/i.test(value);
}

function isValidHttpImageUrl(value: string): boolean {
  if (!/^https?:\/\//i.test(value)) return false;
  try {
    new URL(value);
    return true;
  } catch {
    return false;
  }
}

function isValidLocalImagePath(value: string): boolean {
  // Bounded length is what actually keeps this from matching base64 fragments: real local asset
  // paths are short (e.g. /flex-logo.JPG), while base64 image data is thousands of chars long and
  // (sans the "=" padding char) happens to satisfy this character class too.
  return value.length <= 200 && /^\/[\w./%+-]+$/i.test(value);
}

function normalizeImageSourceToken(value: any): string | null {
  const candidate = String(value || '').trim();
  if (!candidate) return null;
  if (/^https?:\/\/via\.placeholder\.com\//i.test(candidate)) return null;
  if (isValidHttpImageUrl(candidate) || isValidLocalImagePath(candidate) || isValidDataImageUrl(candidate)) {
    return candidate;
  }
  return null;
}

function sanitizeStorageFileName(name: string): string {
  return String(name || 'image')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 90) || 'image';
}

export async function uploadProductImagesToStorage(productId: string, files: File[]): Promise<string[]> {
  const selected = (files || []).filter((file) => file && Number(file.size || 0) > 0);
  if (!supabase || selected.length === 0) return [];

  const uploadedUrls: string[] = [];
  for (const file of selected) {
    const normalizedType = String(file.type || '').toLowerCase();
    if (!ALLOWED_UPLOAD_IMAGE_TYPES.has(normalizedType)) {
      throw new Error(`Unsupported image type for ${file.name}. Allowed: JPG, PNG, WEBP, GIF.`);
    }

    if (Number(file.size || 0) > MAX_UPLOAD_IMAGE_BYTES) {
      throw new Error(`Image ${file.name} exceeds 50MB upload limit.`);
    }

    const ext = String(file.name || '').split('.').pop() || 'jpg';
    const cleanName = sanitizeStorageFileName(file.name || `upload-${Date.now()}.${ext}`);
    const objectPath = `${String(productId || 'product').trim()}/${Date.now()}-${cleanName}`;
    const { error } = await supabase.storage
      .from(PRODUCT_IMAGE_BUCKET)
      .upload(objectPath, file, {
        upsert: false,
        contentType: file.type || undefined,
      });

    if (error) {
      const lowerMessage = String(error.message || '').toLowerCase();
      if (lowerMessage.includes('bucket') && (lowerMessage.includes('not found') || lowerMessage.includes('does not exist'))) {
        throw new Error(`Image upload failed: bucket \"${PRODUCT_IMAGE_BUCKET}\" does not exist. Run migration 008_storage_product_images_setup.sql.`);
      }
      if (lowerMessage.includes('new row violates row-level security policy') || lowerMessage.includes('row level security')) {
        throw new Error(`Image upload failed due to storage policy restrictions for bucket \"${PRODUCT_IMAGE_BUCKET}\". Run migration 008_storage_product_images_setup.sql and ensure insert policy exists for current role.`);
      }
      if (lowerMessage.includes('row level security') || lowerMessage.includes('permission') || lowerMessage.includes('unauthorized')) {
        throw new Error(`Image upload failed due to storage policy restrictions on bucket \"${PRODUCT_IMAGE_BUCKET}\".`);
      }
      throw new Error(`Image upload failed for ${file.name}: ${error.message}`);
    }

    const { data } = supabase.storage.from(PRODUCT_IMAGE_BUCKET).getPublicUrl(objectPath);
    const publicUrl = String(data.publicUrl || '').trim();
    if (!publicUrl) {
      throw new Error(`Image upload succeeded but no public URL was returned for ${file.name}.`);
    }
    uploadedUrls.push(publicUrl);
  }

  return uploadedUrls;
}

/** Uploads a single hero-banner image (desktop or mobile) to the `theme-images` bucket and returns its public URL. */
export async function uploadThemeImage(file: File, folder: 'hero-desktop' | 'hero-mobile'): Promise<string> {
  if (!file || Number(file.size || 0) <= 0) {
    throw new Error('No file selected.');
  }
  if (!supabase) {
    throw new Error('Image upload requires Supabase to be configured.');
  }

  const normalizedType = String(file.type || '').toLowerCase();
  if (!ALLOWED_UPLOAD_IMAGE_TYPES.has(normalizedType)) {
    throw new Error(`Unsupported image type for ${file.name}. Allowed: JPG, PNG, WEBP, GIF.`);
  }
  if (Number(file.size || 0) > MAX_THEME_IMAGE_BYTES) {
    throw new Error(`Image ${file.name} exceeds the 5MB limit for theme images.`);
  }

  const cleanName = sanitizeStorageFileName(file.name || `upload-${Date.now()}`);
  const objectPath = `${folder}/${Date.now()}-${cleanName}`;
  const { error } = await supabase.storage
    .from(THEME_IMAGE_BUCKET)
    .upload(objectPath, file, {
      upsert: false,
      contentType: file.type || undefined,
    });

  if (error) {
    const lowerMessage = String(error.message || '').toLowerCase();
    if (lowerMessage.includes('bucket') && (lowerMessage.includes('not found') || lowerMessage.includes('does not exist'))) {
      throw new Error(`Image upload failed: bucket "${THEME_IMAGE_BUCKET}" does not exist. Run migration 015_storage_theme_images_setup.sql.`);
    }
    if (lowerMessage.includes('row level security') || lowerMessage.includes('permission') || lowerMessage.includes('unauthorized')) {
      throw new Error(`Image upload failed due to storage policy restrictions on bucket "${THEME_IMAGE_BUCKET}".`);
    }
    throw new Error(`Image upload failed for ${file.name}: ${error.message}`);
  }

  const { data } = supabase.storage.from(THEME_IMAGE_BUCKET).getPublicUrl(objectPath);
  const publicUrl = String(data.publicUrl || '').trim();
  if (!publicUrl) {
    throw new Error(`Image upload succeeded but no public URL was returned for ${file.name}.`);
  }
  return publicUrl;
}

function normalizeGender(value: any): ProductGender {
  const normalized = String(value || '').trim().toLowerCase();
  if (normalized === 'women' || normalized === 'woman' || normalized === 'female' || normalized === 'ladies') return 'Women';
  if (normalized === 'men' || normalized === 'man' || normalized === 'male' || normalized === 'gents') return 'Men';
  if (normalized === 'unisex' || normalized === 'uni-sex') return 'Unisex';
  return 'Unisex';
}

function inferGenderFromRow(row: any): ProductGender {
  const explicit = row.Gender ?? row.gender ?? row.Product_Gender ?? row.product_gender;
  if (String(explicit || '').trim()) return normalizeGender(explicit);

  const hintText = [
    row.Name_of_Product,
    row.Name_Product,
    row.name_of_product,
    row.Name_of_Item,
    row.name_of_item,
    row.Type,
    row.type,
  ]
    .map((v) => String(v || '').trim().toLowerCase())
    .filter(Boolean)
    .join(' ');

  if (/\b(women|woman|female|ladies)\b/i.test(hintText)) return 'Women';
  if (/\b(men|man|male|gents)\b/i.test(hintText)) return 'Men';
  if (/\bunisex\b/i.test(hintText)) return 'Unisex';
  return 'Unisex';
}

function buildOrderEmailHtml(
  order: Order,
  items: EmailOrderItem[],
  title: string,
  intro: string
): string {
  const rows = items
    .map((item) => {
      const imageHtml = item.image
        ? `<img src="${escapeHtml(item.image)}" alt="${escapeHtml(item.productName)}" style="width:56px;height:56px;object-fit:cover;border-radius:8px;border:1px solid #e5e7eb;" />`
        : '<div style="width:56px;height:56px;border-radius:8px;border:1px solid #e5e7eb;background:#f9fafb;"></div>';

      return `
        <tr>
          <td style="padding:10px;border-bottom:1px solid #f1f5f9;">${imageHtml}</td>
          <td style="padding:10px;border-bottom:1px solid #f1f5f9;font-weight:700;color:#111827;">${escapeHtml(item.productName)}</td>
          <td style="padding:10px;border-bottom:1px solid #f1f5f9;">${escapeHtml(item.size)}</td>
          <td style="padding:10px;border-bottom:1px solid #f1f5f9;">${item.quantity}</td>
          <td style="padding:10px;border-bottom:1px solid #f1f5f9;">${formatMoney(item.price)}</td>
        </tr>
      `;
    })
    .join('');

  const totalQty = items.reduce((acc, item) => acc + Math.max(0, Number(item.quantity || 0)), 0);
  const location = `${order.governorate}, ${order.district}, ${order.village}`;

  return `
    <div style="font-family:Arial,sans-serif;background:#f8fafc;padding:24px;">
      <div style="max-width:760px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:16px;overflow:hidden;">
        <div style="background:#111827;color:#ffffff;padding:18px 20px;">
          <div style="font-size:18px;font-weight:800;">Flex Fits</div>
          <div style="font-size:13px;opacity:0.9;">${escapeHtml(title)}</div>
        </div>
        <div style="padding:20px;color:#111827;">
          <p style="margin:0 0 12px;font-size:14px;">${escapeHtml(intro)}</p>
          <p style="margin:0 0 16px;font-size:13px;color:#475569;">
            Order ID: <strong>${escapeHtml(order.id)}</strong><br />
            Date: <strong>${escapeHtml(new Date(order.date).toLocaleString())}</strong>
          </p>
          <table style="width:100%;border-collapse:collapse;font-size:13px;margin-bottom:14px;">
            <thead>
              <tr style="text-align:left;background:#f8fafc;color:#475569;">
                <th style="padding:10px;">Image</th>
                <th style="padding:10px;">Item</th>
                <th style="padding:10px;">Size</th>
                <th style="padding:10px;">Qty</th>
                <th style="padding:10px;">Price</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
          <p style="margin:0 0 6px;font-size:13px;">Total Items: <strong>${totalQty}</strong></p>
          <p style="margin:0 0 6px;font-size:13px;">Order Total: <strong>${formatMoney(order.total)}</strong></p>
          <p style="margin:0 0 6px;font-size:13px;">Customer: <strong>${escapeHtml(order.customerName)}</strong> (${escapeHtml(order.customerEmail)})</p>
          <p style="margin:0 0 6px;font-size:13px;">Phone: <strong>${escapeHtml(order.customerPhone)}</strong></p>
          <p style="margin:0 0 6px;font-size:13px;">Location: <strong>${escapeHtml(location)}</strong></p>
          <p style="margin:0 0 18px;font-size:13px;">Address Details: <strong>${escapeHtml(order.addressDetails)}</strong></p>
          <a href="${escapeHtml(SITE_URL)}" style="display:inline-block;padding:10px 14px;background:#ea580c;color:#ffffff;text-decoration:none;border-radius:10px;font-weight:700;">Open Flex Fits Dashboard</a>
        </div>
      </div>
    </div>
  `;
}

async function getItemsWithProductImages(orderItems: Array<{ productId: string; productName: string; quantity: number; size: string; price: number }>): Promise<EmailOrderItem[]> {
  const baseItems: EmailOrderItem[] = orderItems.map((item) => ({
    productId: item.productId,
    productName: item.productName,
    quantity: Math.max(0, Number(item.quantity || 0)),
    size: String(item.size || ''),
    price: Math.max(0, Number(item.price || 0)),
  }));

  if (!supabase || baseItems.length === 0) return baseItems;

  const ids = Array.from(new Set(baseItems.map((item) => String(item.productId || '').trim()).filter(Boolean)));
  if (ids.length === 0) return baseItems;

  const { data, error } = await supabase
    .from('products')
    .select('Product_ID,Pictures')
    .in('Product_ID', ids);

  if (error) {
    console.warn('Unable to fetch product images for email payload:', error.message);
    return baseItems;
  }

  const imageById = new Map<string, string>();
  for (const row of data || []) {
    const id = String((row as any).Product_ID || '').trim();
    const image = String((row as any).Pictures || '').trim();
    if (id && image) imageById.set(id, image);
  }

  return baseItems.map((item) => ({
    ...item,
    image: imageById.get(String(item.productId || '').trim()) || undefined,
  }));
}

async function sendEmailEvent(payload: {
  event: 'order_created_admin' | 'order_received_customer' | 'order_dispatched_customer' | 'order_canceled_customer';
  toEmail: string;
  subject: string;
  html: string;
  order: Order;
  items: EmailOrderItem[];
}): Promise<void> {
  const attemptId = `mail-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (supabase && (payload.event === 'order_dispatched_customer' || payload.event === 'order_canceled_customer')) {
      const { data } = await supabase.auth.getSession();
      if (data.session?.access_token) {
        headers.Authorization = `Bearer ${data.session.access_token}`;
      }
    }

    const response = await fetch('/api/send-order-email', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        event: payload.event,
        orderId: payload.order.id,
        checkoutSessionId:
          payload.event === 'order_created_admin' || payload.event === 'order_received_customer'
            ? getReservationSessionId()
            : undefined,
      }),
    });

    if (!response.ok) {
      throw new Error(`Email relay responded ${response.status}`);
    }

    pushEmailLog({
      id: attemptId,
      ts: new Date().toISOString(),
      event: payload.event,
      toEmail: payload.toEmail,
      subject: payload.subject,
      orderId: payload.order.id,
      status: 'success',
      stage: 'primary',
      detail: 'Server email relay succeeded.',
    });
  } catch (error) {
    const relayError = redactSensitiveText(error instanceof Error ? error.message : String(error));
    pushEmailLog({
      id: attemptId,
      ts: new Date().toISOString(),
      event: payload.event,
      toEmail: payload.toEmail,
      subject: payload.subject,
      orderId: payload.order.id,
      status: 'failed',
      stage: 'primary',
      detail: relayError || 'Server email relay failed.',
    });
  }
}

export async function getCurrentUserIsAdmin(): Promise<boolean> {
  if (!supabase) return false;

  try {
    const { data, error } = await supabase.rpc('is_admin');
    if (error) return false;
    return !!data;
  } catch {
    return false;
  }
}

async function notifyAdminOrderCreated(order: Order): Promise<void> {
  const items = await getItemsWithProductImages(order.items || []);
  const html = buildOrderEmailHtml(
    order,
    items,
    'New Order Created',
    'A new order was placed on Flex Fits. Review and dispatch it from the admin panel.'
  );

  await sendEmailEvent({
    event: 'order_created_admin',
    toEmail: ADMIN_NOTIFICATION_EMAIL,
    subject: `New Order ${order.id} - ${order.customerName}`,
    html,
    order,
    items,
  });
}

async function notifyCustomerOrderDispatched(order: Order): Promise<void> {
  if (!order.customerEmail) return;

  const items = await getItemsWithProductImages(order.items || []);
  const html = buildOrderEmailHtml(
    order,
    items,
    'Order Confirmation - Accepted and Dispatched',
    'Your order has been accepted and dispatched by Flex Fits. Thank you for your trust.'
  );

  await sendEmailEvent({
    event: 'order_dispatched_customer',
    toEmail: order.customerEmail,
    subject: `Your Flex Fits Order ${order.id} is Confirmed`,
    html,
    order,
    items,
  });
}

async function notifyCustomerOrderCanceled(order: Order): Promise<void> {
  if (!order.customerEmail) return;

  const items = await getItemsWithProductImages(order.items || []);
  const html = buildOrderEmailHtml(
    order,
    items,
    'Order Canceled',
    'Your order has been canceled. The order details are included below for your reference.'
  );

  await sendEmailEvent({
    event: 'order_canceled_customer',
    toEmail: order.customerEmail,
    subject: `Your Flex Fits order ${order.id} has been canceled`,
    html,
    order,
    items,
  });
}

function normalizeOrderItems(items: Order['items']): Order['items'] {
  return (items || []).map((item) => ({
    ...item,
    productId: String(item.productId || '').trim(),
    productName: String(item.productName || '').trim(),
    quantity: Math.max(0, Math.floor(Number(item.quantity || 0))),
    size: String(item.size || '').trim(),
    price: Math.max(0, Number(item.price || 0)),
  }));
}

async function notifyCustomerOrderReceived(order: Order): Promise<void> {
  if (!order.customerEmail) return;

  const items = await getItemsWithProductImages(order.items || []);
  const html = buildOrderEmailHtml(
    order,
    items,
    'Order Received - Processing Started',
    'We received your order and started preparing it. You will receive another email once your order is accepted and dispatched.'
  );

  await sendEmailEvent({
    event: 'order_received_customer',
    toEmail: order.customerEmail,
    subject: `We received your Flex Fits order ${order.id}`,
    html,
    order,
    items,
  });
}

function randomSessionToken(): string {
  const cryptoApi = globalThis.crypto;
  if (typeof cryptoApi?.randomUUID === 'function') {
    return `sess-${cryptoApi.randomUUID()}`;
  }

  if (typeof cryptoApi?.getRandomValues === 'function') {
    const bytes = new Uint8Array(24);
    cryptoApi.getRandomValues(bytes);
    return `sess-${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
  }

  return `sess-${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

export function getReservationSessionId(): string {
  try {
    const existing = String(localStorage.getItem(RESERVATION_SESSION_STORAGE_KEY) || '').trim();
    if (existing.length >= 32) return existing;

    // Session IDs generated before migration 024 were too short for its RLS policy and had
    // weaker entropy. Their reservations cannot be transferred safely to a new token, so clear
    // the associated cart once and let the shopper reserve those products again.
    if (existing) {
      localStorage.removeItem('flex_cart');
    }

    const created = randomSessionToken();
    localStorage.setItem(RESERVATION_SESSION_STORAGE_KEY, created);
    return created;
  } catch {
    return randomSessionToken();
  }
}

function readLocalReservations(): StockReservation[] {
  try {
    const raw = localStorage.getItem(LOCAL_RESERVATION_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalReservations(rows: StockReservation[]): void {
  try {
    localStorage.setItem(LOCAL_RESERVATION_STORAGE_KEY, JSON.stringify(rows));
  } catch {
    // Ignore localStorage failures silently.
  }
}

export async function cleanupExpiredReservations(): Promise<number> {
  if (!supabase) {
    const nowMs = Date.now();
    const reservations = readLocalReservations();
    let released = 0;
    const updated = reservations.map((row) => {
      if (row.status === 'active' && new Date(row.expiresAt).getTime() <= nowMs) {
        released += 1;
        return { ...row, status: 'released', releasedAt: new Date().toISOString() } as any;
      }
      return row;
    });
    writeLocalReservations(updated);
    return released;
  }

  try {
    const { data, error } = await supabase.rpc('cleanup_expired_stock_reservations');
    if (error) throw error;
    return Math.max(0, Number(data || 0));
  } catch (error) {
    console.warn('Unable to cleanup expired reservations:', error);
    return 0;
  }
}

export async function getSessionActiveReservations(sessionId: string = getReservationSessionId()): Promise<StockReservation[]> {
  if (!supabase) {
    const nowMs = Date.now();
    const reservations = readLocalReservations();
    return reservations.filter((row) => row.sessionId === sessionId && row.status === 'active' && new Date(row.expiresAt).getTime() > nowMs);
  }

  await cleanupExpiredReservations();
  const { data, error } = await supabase
    .rpc('get_session_active_reservations', {
      p_session_id: sessionId,
    });

  if (error) throw error;

  return (data || []).map((row: any) => ({
    id: String(row.id),
    productId: String(row.product_id || ''),
    size: String(row.size || ''),
    quantity: Math.max(0, Number(row.quantity || 0)),
    sessionId: String(row.session_id || ''),
    status: String(row.status || 'active') as StockReservation['status'],
    reservedAt: String(row.reserved_at || row.created_at || ''),
    expiresAt: String(row.expires_at || ''),
    orderId: row.order_id ? String(row.order_id) : null,
  }));
}

export async function reserveCartLine(payload: {
  productId: string;
  size: string;
  quantity: number;
  existingReservationId?: string;
  sessionId?: string;
}): Promise<{ ok: boolean; message: string; reservationId?: string; expiresAt?: string; availableAfter?: number; reason?: 'size_out_of_stock' | 'reserved_by_others' | 'unknown' }> {
  const sessionId = payload.sessionId || getReservationSessionId();
  const quantity = Math.max(1, Number(payload.quantity || 1));

  if (!supabase) {
    const now = new Date();
    const expires = new Date(now.getTime() + RESERVATION_TTL_SECONDS * 1000);
    const reservations = readLocalReservations();
    const existingIndex = payload.existingReservationId
      ? reservations.findIndex((row) => row.id === payload.existingReservationId && row.sessionId === sessionId && row.status === 'active')
      : -1;

    const activeForSize = reservations
      .filter((row) => row.productId === payload.productId && row.status === 'active' && String(row.size || '').trim().toUpperCase() === String(payload.size || '').trim().toUpperCase() && new Date(row.expiresAt).getTime() > now.getTime())
      .reduce((sum, row) => sum + Math.max(0, Number(row.quantity || 0)), 0);

    const savedProducts = localStorage.getItem('flex_products');
    const products = savedProducts ? JSON.parse(savedProducts) : [];
    const product = (products || []).find((p: Product) => p.Product_ID === payload.productId);
    const normalizedSize = String(payload.size || '').trim();
    const sizeEntries = normalizeSizeStockFromRow({ size_stock: Array.isArray((product as any)?.sizeStock) ? (product as any).sizeStock : [] });
    const matchedSize = sizeEntries.find((entry) => String(entry.size || '').trim().toUpperCase() === normalizedSize.toUpperCase());
    const baseStock = matchedSize
      ? Math.max(0, Number(matchedSize.left ?? matchedSize.stock ?? 0))
      : sizeEntries.length > 0
        ? 0
        : Math.max(0, Number((product as any)?.pieces || 0));
    const currentExistingQty = existingIndex >= 0 ? Math.max(0, Number(reservations[existingIndex].quantity || 0)) : 0;
    const reservedOthers = Math.max(0, activeForSize - currentExistingQty);
    if (baseStock - reservedOthers < quantity) {
      const availableAfter = Math.max(0, baseStock - reservedOthers);
      if (baseStock <= 0) {
        return { ok: false, message: `Size ${payload.size} is currently out of stock.`, availableAfter, reason: 'size_out_of_stock' };
      }
      return { ok: false, message: 'Reserved by another shopper. Please reduce quantity.', availableAfter, reason: 'reserved_by_others' };
    }

    if (existingIndex >= 0) {
      const nextQty = currentExistingQty + quantity;
      reservations[existingIndex] = {
        ...reservations[existingIndex],
        quantity: nextQty,
        size: payload.size,
        reservedAt: now.toISOString(),
        expiresAt: expires.toISOString(),
        status: 'active',
      };
      writeLocalReservations(reservations);
      return {
        ok: true,
        message: 'Reserved successfully.',
        reservationId: reservations[existingIndex].id,
        expiresAt: reservations[existingIndex].expiresAt,
        availableAfter: Math.max(0, baseStock - reservedOthers - nextQty),
      };
    }

    const localReservation: StockReservation = {
      id: `local-res-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      productId: payload.productId,
      size: payload.size,
      quantity,
      sessionId,
      status: 'active',
      reservedAt: now.toISOString(),
      expiresAt: expires.toISOString(),
      orderId: null,
    };
    reservations.unshift(localReservation);
    writeLocalReservations(reservations);
    return {
      ok: true,
      message: 'Reserved successfully.',
      reservationId: localReservation.id,
      expiresAt: localReservation.expiresAt,
      availableAfter: Math.max(0, baseStock - reservedOthers - quantity),
    };
  }

  const { data, error } = await supabase.rpc('reserve_product_stock_fcfs', {
    p_session_id: sessionId,
    p_product_id: payload.productId,
    p_size: payload.size,
    p_quantity: quantity,
    p_ttl_seconds: RESERVATION_TTL_SECONDS,
    p_existing_reservation_id: payload.existingReservationId || null,
  });

  if (error) {
    console.error('reserve_product_stock_fcfs error:', error);
    return { ok: false, message: 'Unable to reserve stock right now. Please retry.', reason: 'unknown' };
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row) return { ok: false, message: 'No reservation result received.' };

  const ok = Boolean(row.ok);
  const availableAfter = row.available_after !== undefined && row.available_after !== null ? Math.max(0, Number(row.available_after)) : undefined;
  const rawMessage = String(row.message || (ok ? 'Reserved successfully.' : 'Reservation failed.'));
  const messageLower = rawMessage.toLowerCase();
  const reason: 'size_out_of_stock' | 'reserved_by_others' | 'unknown' = ok
    ? 'unknown'
    : (availableAfter === 0 || messageLower.includes('out of stock') || messageLower.includes('unavailable'))
      ? 'size_out_of_stock'
      : (messageLower.includes('reserved') || messageLower.includes('another shopper') || messageLower.includes('reduce quantity'))
        ? 'reserved_by_others'
        : 'unknown';

  return {
    ok,
    message: rawMessage,
    reservationId: row.reservation_id ? String(row.reservation_id) : undefined,
    expiresAt: row.expires_at ? String(row.expires_at) : undefined,
    availableAfter,
    reason,
  };
}

export async function releaseCartLineReservation(reservationId?: string, sessionId: string = getReservationSessionId()): Promise<boolean> {
  if (!reservationId) return false;

  if (!supabase) {
    const nowIso = new Date().toISOString();
    const rows = readLocalReservations();
    const next = rows.map((row) => {
      if (row.id === reservationId && row.sessionId === sessionId && row.status === 'active') {
        return { ...row, status: 'released', releasedAt: nowIso } as any;
      }
      return row;
    });
    writeLocalReservations(next);
    return true;
  }

  const { data, error } = await supabase.rpc('release_stock_reservation', {
    p_session_id: sessionId,
    p_reservation_id: reservationId,
  });

  if (error) {
    console.warn('release_stock_reservation error:', error);
    return false;
  }

  return Boolean(data);
}

export async function extendExpiredReservation(reservationId: string, sessionId: string = getReservationSessionId(), extendSeconds = 120): Promise<{ ok: boolean; message: string; expiresAt?: string }> {
  if (!supabase) {
    const now = Date.now();
    const rows = readLocalReservations();
    const index = rows.findIndex((row) => row.id === reservationId && row.sessionId === sessionId && row.status === 'active');
    if (index < 0) return { ok: false, message: 'Reservation cannot be extended.' };
    const currentExp = new Date(rows[index].expiresAt).getTime();
    if (currentExp > now || currentExp < now - 120000) {
      return { ok: false, message: 'Reservation cannot be extended.' };
    }
    const exp = new Date(now + Math.max(30, extendSeconds) * 1000).toISOString();
    rows[index] = { ...rows[index], expiresAt: exp };
    writeLocalReservations(rows);
    return { ok: true, message: 'Reservation extended.', expiresAt: exp };
  }

  const { data, error } = await supabase.rpc('extend_stock_reservation', {
    p_session_id: sessionId,
    p_reservation_id: reservationId,
    p_extend_seconds: extendSeconds,
  });

  if (error) {
    console.warn('extend_stock_reservation error:', error);
    return { ok: false, message: 'Reservation cannot be extended.' };
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row) return { ok: false, message: 'Reservation cannot be extended.' };
  return {
    ok: Boolean(row.ok),
    message: String(row.message || ''),
    expiresAt: row.expires_at ? String(row.expires_at) : undefined,
  };
}

export async function commitCheckoutReservations(orderId: string, reservationIds: string[], sessionId: string = getReservationSessionId()): Promise<void> {
  const ids = Array.from(new Set(reservationIds.map((v) => String(v || '').trim()).filter(Boolean)));
  if (ids.length === 0) {
    throw new Error('Some items in your cart have expired.');
  }

  if (!supabase) {
    const nowIso = new Date().toISOString();
    const rows = readLocalReservations();
    const matching = rows.filter((row) => ids.includes(row.id) && row.sessionId === sessionId && row.status === 'active' && new Date(row.expiresAt).getTime() > Date.now());
    if (matching.length !== ids.length) {
      throw new Error('Some items in your cart have expired.');
    }

    const savedProducts = localStorage.getItem('flex_products');
    const products: Product[] = savedProducts ? JSON.parse(savedProducts) : [];
    const nextProducts = normalizeLocalProductStockFromReservations(
      products,
      matching.map((row) => ({ productId: row.productId, size: row.size, quantity: row.quantity }))
    );

    const updated = rows.map((row) => {
      if (!ids.includes(row.id) || row.sessionId !== sessionId || row.status !== 'active' || new Date(row.expiresAt).getTime() <= Date.now()) {
        return row;
      }
      return { ...row, status: 'confirmed', orderId, confirmedAt: nowIso } as any;
    });

    localStorage.setItem('flex_products', JSON.stringify(nextProducts));
    writeLocalReservations(updated);
    return;
  }

  const { data, error } = await supabase.rpc('commit_checkout_reservations', {
    p_session_id: sessionId,
    p_order_id: orderId,
    p_reservation_ids: ids,
  });

  if (error) {
    console.error('commit_checkout_reservations error:', error);
    const rawMessage = String((error as any)?.message || '').toLowerCase();
    const rawDetails = String((error as any)?.details || '').toLowerCase();
    const rawHint = String((error as any)?.hint || '').toLowerCase();
    const isExpiredError =
      rawMessage.includes('expired') ||
      rawDetails.includes('expired') ||
      rawHint.includes('expired');

    if (isExpiredError) {
      throw new Error('Some items in your cart have expired.');
    }

    const detail = String((error as any)?.details || '').trim();
    const hint = String((error as any)?.hint || '').trim();
    const message = String((error as any)?.message || 'Checkout stock commit failed.').trim();
    const composed = [message, detail, hint].filter(Boolean).join(' | ');
    throw new Error(composed || 'Checkout stock commit failed.');
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row || !row.ok) {
    throw new Error(String(row?.message || 'Some items in your cart have expired.'));
  }
}

// ==================== PRODUCTS ====================

function toNumberOrNull(value: any): number | null {
  if (value === null || value === undefined) return null;
  const normalized = String(value).trim().replace(/,/g, '');
  if (normalized === '') return null;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Normalize colors from DB row (text[], legacy text, or comma-separated). */
export function normalizeColorsFromRow(p: any): string[] {
  const tokens: string[] = [];
  const push = (s: string) => {
    const t = String(s || '').trim().toLowerCase();
    if (t) tokens.push(t);
  };
  const rawArr = p.colors ?? p.Colors;
  if (Array.isArray(rawArr)) {
    for (const c of rawArr) push(String(c));
  }
  const legacy = p.color ?? p.Color ?? p.Colour ?? p.colour;
  if (typeof legacy === 'string' && legacy.trim()) {
    for (const part of legacy.split(',')) push(part);
  }
  return Array.from(new Set(tokens));
}

/** Tokens for filters / UI (works for Product from API or legacy `color` string). */
export function getProductColorTokens(product: Product): string[] {
  return normalizeColorsFromRow(product as any);
}

function normalizeImageListFromRow(p: any): string[] {
  const values: string[] = [];
  const push = (value: any) => {
    const token = normalizeImageSourceToken(value);
    if (token) values.push(token);
  };

  const rawImages = p.images ?? p.Images ?? p.pictures ?? p.Pictures;
  if (Array.isArray(rawImages)) {
    for (const image of rawImages) push(image);
  } else if (typeof rawImages === 'string' && rawImages.trim()) {
    const raw = rawImages.trim();
    if (/^data:image\//i.test(raw)) {
      // A data URL contains a required comma; splitting would corrupt it.
      push(raw);
    } else {
      for (const image of raw.split(',')) push(image);
    }
  }

  if (values.length === 0) {
    push(p.image ?? p.Image ?? p.picture ?? p.Picture);
  }

  return Array.from(new Set(values));
}

function normalizeSizeStockFromRow(p: any): ProductSizeStock[] {
  const raw = p.size_stock ?? p.sizeStock ?? p.sizes_stock ?? p.Size_Stock;
  const parsed: any[] = Array.isArray(raw)
    ? raw
    : typeof raw === 'string' && raw.trim()
      ? (() => {
          try {
            const json = JSON.parse(raw);
            return Array.isArray(json) ? json : [];
          } catch {
            return [];
          }
        })()
      : [];

  return parsed
    .map((entry) => {
      const fallbackStock = Math.max(0, Math.floor(Number(entry?.left ?? entry?.Left ?? 0))) + Math.max(0, Math.floor(Number(entry?.sold ?? entry?.Sold ?? 0)));
      const stock = Math.max(0, Math.floor(Number(entry?.stock ?? entry?.Stock ?? fallbackStock)));
      const soldRaw = Math.max(0, Math.floor(Number(entry?.sold ?? entry?.Sold ?? 0)));
      const sold = Math.min(stock, soldRaw);
      const left = Math.max(0, stock - sold);
      return {
        size: String(entry?.size ?? entry?.Size ?? entry?.label ?? '').trim(),
        stock,
        left,
        sold,
      };
    })
    .filter((entry) => entry.size);
}

function mapProductRowToAppProduct(p: any): Product {
  const colors = normalizeColorsFromRow(p);
  const images = applyProductPhotoOverrides(p.Product_ID, normalizeImageListFromRow(p));
  const sizeStock = normalizeSizeStockFromRow(p);
  const stockTotalFromColumns = Math.max(0, toNumberOrNull(p.Stock ?? p.stock ?? p.initial_stock) ?? 0);
  const sizeSummary = getSizeStockSummary(sizeStock);
  const soldFromColumns = Math.max(0, toNumberOrNull(p.Items_Sold ?? p.items_sold ?? p.sold) ?? 0);
  const stockTotal = sizeStock.length > 0 ? sizeSummary.totalStock : stockTotalFromColumns;
  const normalizedSold = sizeStock.length > 0 ? sizeSummary.totalSold : soldFromColumns;
  const normalizedPieces = sizeStock.length > 0
    ? sizeSummary.totalLeft
    : Math.max(0, stockTotal - normalizedSold);
  const sizes = sizeStock.length > 0
    ? sizeStock.map((entry) => entry.size)
    : (p.SIZE ? String(p.SIZE).split(',').map((s: string) => s.trim()).filter(Boolean) : []) || p.sizes || [];
  return {
    Product_ID: p.Product_ID,
    brandName: p.Name_of_Brand || p.name_of_brand || '',
    productName: p.Name_of_Product || p.Name_Product || p.name_of_product || p.Name_of_Item || p.name_of_item || '',
    gender: inferGenderFromRow(p),
    name: [
      p.Name_of_Brand || p.name_of_brand || '',
      p.Name_of_Product || p.Name_Product || p.name_of_product || p.Name_of_Item || p.name_of_item || ''
    ].filter(Boolean).join(' - ') || p.name || '',
    category: p.Category || p.category,
    type: p.Type || p.type,
    price: toNumberOrNull(p.Price ?? p.price) ?? 0,
    cost: toNumberOrNull(p.Cost ?? p.cost) ?? 0,
    initialStock: stockTotal,
    pieces: normalizedPieces,
    sold: normalizedSold,
    sizes,
    sizeStock,
    image: normalizeProductImage(images[0] || p.Pictures || p.pictures || p.picture || p.image),
    images,
    isAuthentic: p.is_authentic ?? true,
    status: p.Status || p.status,
    originalPrice: toNumberOrNull(p.original_price ?? p.Original_Price ?? p.originalPrice),
    onSale: Boolean(p.on_sale ?? p.On_Sale ?? p.onSale),
    colors,
    color: colors.length ? colors.join(', ') : undefined,
    createdAt: p.created_at ?? p.createdAt ?? undefined,
    description: typeof p.description === 'string' ? p.description : '',
  };
}

async function subtractActiveReservationsFromProducts(products: Product[]): Promise<void> {
  if (!supabase || products.length === 0) return;
  try {
    const { data: reservationRows } = await supabase
      .rpc('get_active_stock_reservation_totals');

    const reservedByProductAndSize = new Map<string, number>();
    for (const row of reservationRows || []) {
      const productId = String((row as any).product_id || '').trim();
      const size = String((row as any).size || '').trim().toUpperCase();
      const qty = Math.max(0, Number((row as any).quantity || 0));
      if (!productId || !size || qty <= 0) continue;
      const key = `${productId}::${size}`;
      reservedByProductAndSize.set(key, (reservedByProductAndSize.get(key) || 0) + qty);
    }

    for (const product of products) {
      const sizeEntries = normalizeSizeStockFromRow({ size_stock: Array.isArray(product.sizeStock) ? product.sizeStock : [] });
      if (sizeEntries.length > 0) {
        const nextEntries = sizeEntries.map((entry) => {
          const key = `${String(product.Product_ID || '').trim()}::${String(entry.size || '').trim().toUpperCase()}`;
          const reserved = Math.max(0, reservedByProductAndSize.get(key) || 0);
          if (reserved <= 0) return entry;
          return {
            ...entry,
            left: Math.max(0, Math.floor(Number(entry.left || 0)) - reserved),
          };
        });
        product.sizeStock = nextEntries;
        product.pieces = nextEntries.reduce((sum, entry) => sum + Math.max(0, Math.floor(Number(entry.left || 0))), 0);
      } else {
        const reserved = Math.max(0, Array.from(reservedByProductAndSize.entries())
          .filter(([key]) => key.startsWith(`${String(product.Product_ID || '').trim()}::`))
          .reduce((sum, [, qty]) => sum + qty, 0));
        product.pieces = Math.max(0, Number(product.pieces || 0) - reserved);
      }
    }
  } catch {
    // Keep product list available even if reservation table is not migrated yet.
  }
}

export async function getProducts(): Promise<Product[]> {
  if (!supabase) {
    // Fallback to localStorage if Supabase not configured
    const saved = localStorage.getItem('flex_products');
    const products: Product[] = saved ? JSON.parse(saved) : [];
    const reservations = readLocalReservations().filter((row) => row.status === 'active' && new Date(row.expiresAt).getTime() > Date.now());
    // Local fallback stores tagIds directly on each product object (no join table needed).
    return normalizeLocalProductStockFromReservations(
      products,
      reservations.map((row) => ({ productId: row.productId, size: row.size, quantity: row.quantity }))
    );
  }

  try {
    const { data, error } = await supabase
      .from('products')
      .select('*');

    if (error) throw error;

    const transformed = (data || []).map((p: any) => mapProductRowToAppProduct(p));

    await subtractActiveReservationsFromProducts(transformed);
    await attachProductTags(transformed);

    // Keep fallback cache aligned with database to avoid stale rollback on refresh.
    localStorage.setItem('flex_products', JSON.stringify(transformed));
    return transformed;
  } catch (error) {
    console.error('Error fetching products:', error);
    // Fallback to localStorage
    const saved = localStorage.getItem('flex_products');
    return saved ? JSON.parse(saved) : [];
  }
}

export async function saveProduct(product: Product): Promise<void> {
  if (!supabase) {
    // Fallback to localStorage
    const saved = localStorage.getItem('flex_products');
    const products = saved ? JSON.parse(saved) : [];
    const existing = products.findIndex((p: Product) => p.Product_ID === product.Product_ID);
    if (existing >= 0) {
      // Keep stored tags and description when this save doesn't carry them (same rule as the database path).
      const prev = products[existing];
      products[existing] = {
        ...product,
        tagIds: product.tagIds !== undefined ? product.tagIds : prev.tagIds,
        description: product.description !== undefined ? product.description : prev.description,
      };
    } else {
      products.unshift(product);
    }
    localStorage.setItem('flex_products', JSON.stringify(products));
    return;
  }

  try {
    // Debug: Log the product payload before any DB operation
    console.log('[saveProduct] Attempting to save product:', JSON.stringify(product, null, 2));
    let colors: string[] = [];
    if (Array.isArray(product.colors) && product.colors.length > 0) {
      colors = Array.from(
        new Set(product.colors.map((c: string) => String(c).trim().toLowerCase()).filter(Boolean))
      );
    } else if (typeof product.color === 'string' && product.color.trim()) {
      colors = product.color.split(',').map((c: string) => c.trim().toLowerCase()).filter(Boolean);
    }
    // Debug: Log normalized colors
    console.log('[saveProduct] Normalized colors:', colors);

    // Do not send `colors` in upsert: mixed case / cache issues can fail the whole row.
    // Persist colors in a follow-up PATCH (tries array + legacy text column names).
    const productId = String(product.Product_ID || '').trim();
    if (!productId) {
      console.error('[saveProduct] Product_ID is missing or empty. Aborting save.');
      throw new Error('Product_ID is required to save a product.');
    }

    const normalizedSizeStock = normalizeSizeStockFromRow({ size_stock: Array.isArray(product.sizeStock) ? product.sizeStock : [] });
    const sizeSummary = getSizeStockSummary(normalizedSizeStock);

    // Validate stock and items_sold
    const stock = normalizedSizeStock.length > 0
      ? sizeSummary.totalStock
      : Math.floor(Number(product.initialStock));
    const itemsSold = normalizedSizeStock.length > 0
      ? sizeSummary.totalSold
      : Math.floor(Number(product.sold));
    if (
      !Number.isInteger(stock) ||
      !Number.isInteger(itemsSold) ||
      stock < 0 ||
      itemsSold < 0 ||
      itemsSold > stock
    ) {
      throw new Error('Invalid stock values: stock and items_sold must be integers, >= 0, and items_sold <= stock.');
    }

    // ENFORCE SYSTEM INVARIANT (Backend calculation is source of truth)
    const computedPieces = normalizedSizeStock.length > 0
      ? sizeSummary.totalLeft
      : stock - itemsSold;
    product.initialStock = stock;
    product.sold = itemsSold;
    product.pieces = computedPieces;
    product.sizeStock = normalizedSizeStock;

    const basePayload: Record<string, unknown> = {
      Product_ID: productId,
      Name_of_Brand: product.brandName || product.name,
      Name_of_Product: product.productName || product.name,
      Category: product.category,
      Type: product.type,
      Price: product.price,
      Cost: product.cost,
      Stock: stock,
      Items_Sold: itemsSold,
      SIZE: product.sizes.join(','),
      Status: resolveNextProductStatus(product.status || 'Active', computedPieces),
      Pictures: product.images?.[0] || product.image,
      images: product.images && product.images.length > 0 ? product.images : [product.image].filter(Boolean),
      colors: colors,
      size_stock: normalizedSizeStock,
      original_price: product.originalPrice ?? null,
      on_sale: Boolean(product.onSale),
    };
    // Only touch the description when the caller knows it, so saves that don't carry it keep the stored text.
    if (product.description !== undefined) basePayload.description = String(product.description || '').trim() || null;
    // Debug: Log the basePayload that will be sent to Supabase
    console.log('[saveProduct] basePayload for DB (colors included):', JSON.stringify(basePayload, null, 2));

    const isMissingSchemaColumn = (
      err: { message?: string; details?: string; hint?: string; code?: string } | null,
      columnName: string
    ) => {
      if (!err) return false;
      const raw = `${err.message || ''} ${err.details || ''} ${err.hint || ''}`;
      const t = raw.toLowerCase();
      const col = columnName.toLowerCase();
      // Avoid matching `id` inside `product_id` / `Product_ID` (t.includes('id') is a false positive).
      const colReferenced =
        col === 'id'
          ? /['"]id['"]/.test(raw) || /\bthe\s+['"]id['"]\s+column\b/i.test(raw) || /\bcolumn\s+['"]id['"]\s+of\b/i.test(raw)
          : t.includes(col) || raw.toLowerCase().includes(`'${col}'`);
      return (
        colReferenced &&
        (t.includes('column') || t.includes('schema cache') || err.code === 'PGRST204')
      );
    };

    /** PostgREST 400: no UNIQUE constraint / wrong onConflict target (e.g. only PK is `id`). */
    const isOnConflictTargetError = (err: { message?: string; details?: string; hint?: string } | null) => {
      if (!err) return false;
      const t = `${err.message || ''} ${err.details || ''} ${err.hint || ''}`.toLowerCase();
      return (
        t.includes('no unique') ||
        t.includes('unique constraint') ||
        t.includes('exclusion constraint matching') ||
        t.includes('on conflict') ||
        t.includes('42p10')
      );
    };

    const requestedGender = normalizeGender(product.gender);
    const db = supabase;

    const omitUndefined = (row: Record<string, unknown>): Record<string, unknown> => {
      const o: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(row)) {
        if (v !== undefined) o[k] = v;
      }
      return o;
    };

    /**
     * Second attempt when Pascal CSV keys fail: keep the same column names as `basePayload` (Category, Type, …).
     * True snake_case keys like `category` break PostgREST when the table only has quoted `"Category"` (PGRST204).
     * Only swap the business key to `product_id` for tables that use snake_case there.
     */
    const buildRowWithSnakeProductIdOnly = (): Record<string, unknown> => {
      const row: Record<string, unknown> = { ...basePayload, Gender: requestedGender };
      delete row.Product_ID;
      row.product_id = productId;
      return row;
    };

    const isUnknownJsonKeyError = (err: { message?: string; details?: string; code?: string } | null) => {
      if (!err) return false;
      const t = `${err.message || ''} ${err.details || ''}`.toLowerCase();
      return (
        err.code === 'PGRST204' ||
        (t.includes('column') &&
          (t.includes('schema cache') || t.includes('could not find') || t.includes('unknown')))
      );
    };

    /** Insert or update by business product key without `upsert` / `on_conflict` (avoids PostgREST `id` / cache issues). */
    const persistByProductId = async (row: Record<string, unknown>) => {
      const cleanNoId: Record<string, unknown> = omitUndefined({ ...row });
      delete cleanNoId.id;

      const insertNeedsPkId = (err: { message?: string; details?: string; code?: string } | null) => {
        if (!err) return false;
        if (err.code === '23502') return true;
        const t = `${err.message || ''} ${err.details || ''}`.toLowerCase();
        return (
          (t.includes('null value') && /['"]id['"]/.test(t) && (t.includes('not null') || t.includes('not-null'))) ||
          (t.includes('violates not-null constraint') && /['"]id['"]/.test(t))
        );
      };

      for (const key of ['Product_ID', 'product_id'] as const) {
        const { data: existing, error: selErr } = await db
          .from('products')
          .select(key)
          .eq(key, productId)
          .maybeSingle();

        if (selErr) {
          if (key === 'Product_ID' && isMissingSchemaColumn(selErr, 'Product_ID')) continue;
          if (key === 'product_id' && isMissingSchemaColumn(selErr, 'product_id')) continue;
          return { error: selErr };
        }

        if (existing) {
          return db.from('products').update(cleanNoId).eq(key, productId);
        }

        let ins = await db.from('products').insert(cleanNoId);
        if (!ins.error) return ins;
        if (ins.error.code === '23505') {
          return db.from('products').update(cleanNoId).eq(key, productId);
        }
        if (insertNeedsPkId(ins.error)) {
          const withPkId = { ...cleanNoId, id: productId };
          ins = await db.from('products').insert(withPkId);
          if (!ins.error) return ins;
          if (ins.error.code === '23505') {
            return db.from('products').update(withPkId).eq(key, productId);
          }
        }
        if (key === 'Product_ID') continue;
        return ins;
      }

      return {
        error: {
          message:
            'Could not resolve products row by Product_ID or product_id (check column names and RLS SELECT).',
          code: 'PGRST-flexfits',
        } as any,
      };
    };

    const upsertTry = async (payload: Record<string, unknown>, onConflict: string) =>
      db.from('products').upsert(payload, { onConflict });

    const withIdPk = { id: productId, ...basePayload };
    let upsertPayload: Record<string, unknown> = { ...basePayload, Gender: requestedGender };
    let { error } = await persistByProductId(upsertPayload);
    if (error) {
      console.error('[saveProduct] persistByProductId error:', error);
    } else {
      console.log('[saveProduct] persistByProductId success');
    }

    if (error && isUnknownJsonKeyError(error)) {
      upsertPayload = buildRowWithSnakeProductIdOnly();
      ({ error } = await persistByProductId(upsertPayload));
      if (error) {
        console.error('[saveProduct] persistByProductId (snake_case) error:', error);
      } else {
        console.log('[saveProduct] persistByProductId (snake_case) success');
      }
    }

    /** Multi-shape writes when Product_ID-only `select` paths failed or JSON keys mismatch. */
    const persistByLegacyPk = async () => {
      const name =
        [product.brandName, product.productName].filter(Boolean).join(' - ') ||
        product.name ||
        '';
      const rowLower: Record<string, unknown> = {
        id: productId,
        name,
        gender: requestedGender,
        category: product.category,
        type: product.type,
        price: product.price,
        cost: product.cost,
        initial_stock: product.initialStock,
        sizes: Array.isArray(product.sizes) && product.sizes.length > 0 ? product.sizes : [],
        image: product.image || '',
        is_authentic: product.isAuthentic ?? true,
      };
      const rowPascal: Record<string, unknown> = {
        id: productId,
        name,
        Gender: requestedGender,
        Category: product.category,
        Type: product.type,
        Price: product.price,
        Cost: product.cost,
        initial_stock: product.initialStock,
        sizes: Array.isArray(product.sizes) && product.sizes.length > 0 ? product.sizes : [],
        image: product.image || '',
        is_authentic: product.isAuthentic ?? true,
      };
      const rowFullCsv: Record<string, unknown> = {
        id: productId,
        ...basePayload,
        Gender: requestedGender,
      };
      const rowCsvNoId: Record<string, unknown> = { ...basePayload, Gender: requestedGender };

      let eqKey: 'Product_ID' | 'product_id' | null = null;
      for (const key of ['Product_ID', 'product_id'] as const) {
        const { data: ex, error: selErr } = await db
          .from('products')
          .select(key)
          .eq(key, productId)
          .maybeSingle();
        if (selErr) {
          if (isMissingSchemaColumn(selErr, key)) continue;
          return { error: selErr };
        }
        if (ex) {
          eqKey = key;
          break;
        }
      }

      const tryWrite = async (r: Record<string, unknown>) => {
        const body = omitUndefined({ ...r });
        if (eqKey) {
          return db.from('products').update(body).eq(eqKey, productId);
        }
        const ins = await db.from('products').insert(body);
        if (ins.error?.code === '23505') {
          for (const k of ['Product_ID', 'product_id'] as const) {
            const u = await db.from('products').update(body).eq(k, productId);
            if (!u.error) return u;
            if (!isMissingSchemaColumn(u.error, k)) break;
          }
        }
        return ins;
      };

      const variants = [rowFullCsv, rowPascal, rowLower, rowCsvNoId];
      let out = await tryWrite(variants[0]);
      for (let i = 1; i < variants.length; i++) {
        if (!out.error || !isUnknownJsonKeyError(out.error)) break;
        out = await tryWrite(variants[i]);
      }
      return out;
    };

    if (
      error &&
      (error.code === 'PGRST-flexfits' ||
        String(error.message || '').includes('Could not resolve products row') ||
        isUnknownJsonKeyError(error))
    ) {
      ({ error } = await persistByLegacyPk());
      if (error) {
        console.error('[saveProduct] persistByLegacyPk error:', error);
      } else {
        console.log('[saveProduct] persistByLegacyPk success');
      }
    }

    const insertLikelyNeedsIdColumn = (err: typeof error) => {
      // id column is not used in this schema anymore
      return false;
    };

    const shouldTryIdKeyUpsert = (err: typeof error) =>
      !!err &&
      (isOnConflictTargetError(err) ||
        isMissingSchemaColumn(err, 'Product_ID') ||
        isMissingSchemaColumn(err, 'product_id'));

    if (error && shouldTryIdKeyUpsert(error)) {
      // Do not attempt upsert with 'id' as conflict target; this column does not exist.
      // Only try with Product_ID or product_id as conflict targets if needed.
      // If you reach here, the schema is not compatible.
      console.error('[saveProduct] Schema is not compatible: products.id does not exist.');
      throw new Error('Product upsert failed: products.id does not exist. Please ensure all code and schema use Product_ID as the key.');
    }

    if (error && isMissingSchemaColumn(error, 'gender')) {
      upsertPayload = { ...basePayload };
      ({ error } = await persistByProductId(upsertPayload));
      if (error) {
        console.error('[saveProduct] persistByProductId (no gender) error:', error);
      } else {
        console.log('[saveProduct] persistByProductId (no gender) success');
      }
    }

    if (error && isMissingSchemaColumn(error, 'gender')) {
      upsertPayload = { ...withIdPk };
      ({ error } = await upsertTry(upsertPayload, 'id'));
      if (error) {
        console.error('[saveProduct] upsertTry (id) error:', error);
      } else {
        console.log('[saveProduct] upsertTry (id) success');
      }
      if (error && isMissingSchemaColumn(error, 'id')) {
        upsertPayload = { ...basePayload };
        ({ error } = await persistByProductId(upsertPayload));
        if (error) {
          console.error('[saveProduct] persistByProductId (after id) error:', error);
        } else {
          console.log('[saveProduct] persistByProductId (after id) success');
        }
      }
    }

    if (error && (isOnConflictTargetError(error) || isMissingSchemaColumn(error, 'id'))) {
      upsertPayload = { ...basePayload, Gender: requestedGender };
      ({ error } = await persistByProductId(upsertPayload));
      if (error) {
        console.error('[saveProduct] persistByProductId (onConflict/id) error:', error);
      } else {
        console.log('[saveProduct] persistByProductId (onConflict/id) success');
      }
    }

    if (error && isMissingSchemaColumn(error, 'gender')) {
      upsertPayload = { ...basePayload };
      ({ error } = await persistByProductId(upsertPayload));
      if (error) {
        console.error('[saveProduct] persistByProductId (final no gender) error:', error);
      } else {
        console.log('[saveProduct] persistByProductId (final no gender) success');
      }
    }

    if (error) {
      console.error('[saveProduct] FINAL ERROR:', error);
      console.error('[saveProduct] FINAL PAYLOAD:', JSON.stringify(upsertPayload, null, 2));
      console.error('[saveProduct] ORIGINAL PRODUCT:', JSON.stringify(product, null, 2));
      const detail = [error.message, error.details, error.hint].filter(Boolean).join(' | ');
      throw new Error(
        detail ||
          'Product upsert failed. Typical fixes: UNIQUE("Product_ID") or PK id + upsert; extend category CHECK for Underwear; reload PostgREST schema cache.'
      );
    }

    // Colors are now saved as part of the main payload above.
    // No follow-up PATCH needed.
    console.log('[saveProduct] Product saved successfully with colors:', colors);

    await syncProductTags(productId, product.tagIds);
  } catch (error) {
    console.error('Error saving product (full):', error);
    throw error;
  }
}

/** Products whose `colors` array contains ALL of the selected tokens (AND). Uses PostgREST `cs`. */
export async function filterProductsByColors(selectedColors: string[]): Promise<Product[]> {
  const normalized = Array.from(
    new Set(selectedColors.map((c) => String(c).trim().toLowerCase()).filter(Boolean))
  );
  if (!supabase) {
    const all = await getProducts();
    return all.filter((p) => {
      const list = normalizeColorsFromRow(p);
      return normalized.length > 0 && normalized.every((c) => list.includes(c));
    });
  }
  if (!normalized.length) return getProducts();

  const { data, error } = await supabase
    .from('products')
    .select('*')
    .contains('colors', normalized);

  if (error) throw error;

  const transformed = (data || []).map((p: any) => mapProductRowToAppProduct(p));
  await subtractActiveReservationsFromProducts(transformed);
  return transformed;
}

/**
 * Admin: set sellable quantity shown to customers (`nextDisplayedPieces` matches `getProducts()` pieces
 * after reservation subtraction). Persists `Items_LEFT_in_stock` = displayed + active reservation qty.
 */
export async function patchProductStockLevels(productId: string, nextDisplayedPieces: number): Promise<void> {
  const clamped = Math.max(0, Math.floor(Number(nextDisplayedPieces)));
  if (!supabase) {
    const saved = localStorage.getItem('flex_products');
    const products: Product[] = saved ? JSON.parse(saved) : [];
    const i = products.findIndex((p) => p.Product_ID === productId);
    if (i >= 0) {
      products[i] = { ...products[i], pieces: clamped };
      localStorage.setItem('flex_products', JSON.stringify(products));
    }
    return;
  }

  // This function is now deprecated: items_left_in_stock is generated, so only stock/items_sold should be updated by admin UI.
  // Recommend removing this function from admin UI. If needed, update stock/items_sold directly via saveProduct.
  throw new Error('patchProductStockLevels is deprecated. Use saveProduct with updated stock/items_sold.');
}

export async function deleteProduct(productId: string): Promise<void> {
  if (!supabase) {
    // Fallback to localStorage
    const saved = localStorage.getItem('flex_products');
    const products = saved ? JSON.parse(saved) : [];
    const filtered = products.filter((p: Product) => p.Product_ID !== productId);
    localStorage.setItem('flex_products', JSON.stringify(filtered));
    return;
  }

  try {
    const keysToTry = ['Product_ID', 'id', 'product_id'];
    let lastError: any = null;

    for (const key of keysToTry) {
      const { error } = await supabase
        .from('products')
        .delete()
        .eq(key, productId);
        
      if (!error) {
        return; // Success
      }
      
      // If error is not a "missing column" error, it's a real DB error (like Foreign Key constraint)
      if (error.code !== 'PGRST204' && !String(error.message).includes(key)) {
        throw error;
      }
      
      lastError = error;
    }

    if (lastError) throw lastError;

  } catch (error: any) {
    console.error('Error deleting product:', error);
    if (error?.code === '23503') {
      throw new Error('This product cannot be deleted because it is tied to existing orders. Please cancel or delete the related orders first, or just mark the product as "Discontinued".');
    }
    throw error;
  }
}

export async function updateProductStock(
  productId: string,
  quantityChange: number
): Promise<void> {
  if (!supabase) {
    // Fallback to localStorage
    const saved = localStorage.getItem('flex_products');
    const products = saved ? JSON.parse(saved) : [];
    const product = products.find((p: Product) => p.Product_ID === productId);
    if (product) {
      product.pieces = Math.max(0, product.pieces - quantityChange);
      product.sold = (product.sold || 0) + quantityChange;
      localStorage.setItem('flex_products', JSON.stringify(products));
    }
    return;
  }

  try {
    // Get current product
    const { data: product, error: fetchError } = await supabase
      .from('products')
      .select('Stock, Items_Sold')
      .eq('Product_ID', productId)
      .single();

    if (fetchError || !product) {
      throw new Error(`Stock update failed: product ${productId} not found.`);
    }

    const stock = Math.floor(Number((product as any).Stock || 0));
    const itemsSold = Math.floor(Number((product as any).Items_Sold || 0));
    if (!Number.isInteger(stock) || !Number.isInteger(itemsSold) || stock < 0 || itemsSold < 0 || itemsSold > stock) {
      throw new Error('Invalid stock values in DB.');
    }

    // Only allow incrementing items_sold (for a sale), or decrementing (for a return/cancel)
    const newItemsSold = itemsSold + quantityChange;
    if (newItemsSold < 0 || newItemsSold > stock) {
      throw new Error('Stock update failed: items_sold would be out of bounds.');
    }

    const { error } = await supabase
      .from('products')
      .update({ Items_Sold: newItemsSold })
      .eq('Product_ID', productId);

    if (error) throw error;
  } catch (error) {
    console.error('Error updating product stock:', error);
    throw error;
  }
}

export async function updateProductSizeStock(productId: string, size: string, quantityChange: number): Promise<void> {
  const normalizedSize = String(size || '').trim();
  const delta = Math.floor(Number(quantityChange));
  if (!normalizedSize || !Number.isFinite(delta) || delta === 0) return;

  if (!supabase) {
    const saved = localStorage.getItem('flex_products');
    const products: Product[] = saved ? JSON.parse(saved) : [];
    const product = products.find((item) => item.Product_ID === productId);
    if (product) {
      const normalizedEntries = normalizeSizeStockFromRow({ size_stock: product.sizeStock || [] });
      const nextSizeStock = normalizedEntries.length > 0
        ? normalizedEntries.map((entry) => {
            if (String(entry.size || '').trim().toUpperCase() !== normalizedSize.toUpperCase()) return entry;
            const stock = Math.max(0, Math.floor(Number(entry.stock || 0)));
            const nextSold = Math.max(0, Math.min(stock, Math.floor(Number(entry.sold || 0)) + delta));
            const nextLeft = Math.max(0, stock - nextSold);
            return { ...entry, left: nextLeft, sold: nextSold };
          })
        : product.sizeStock;
      product.sizeStock = nextSizeStock;
      if (Array.isArray(nextSizeStock)) {
        const summary = getSizeStockSummary(nextSizeStock);
        product.initialStock = summary.totalStock;
        product.pieces = summary.totalLeft;
        product.sold = summary.totalSold;
        product.status = resolveNextProductStatus(product.status, summary.totalLeft);
      }
      localStorage.setItem('flex_products', JSON.stringify(products));
    }
    return;
  }

  try {
    const { data: product, error: fetchError } = await supabase
      .from('products')
      .select('size_stock')
      .eq('Product_ID', productId)
      .single();

    if (fetchError || !product) {
      throw new Error(`Stock update failed: product ${productId} not found.`);
    }

    const currentEntries = normalizeSizeStockFromRow(product);
    const nextEntries = currentEntries.map((entry) => {
      if (String(entry.size || '').trim().toUpperCase() !== normalizedSize.toUpperCase()) return entry;
      const stock = Math.max(0, Math.floor(Number(entry.stock || 0)));
      const nextSold = Math.max(0, Math.min(stock, Math.floor(Number(entry.sold || 0)) + delta));
      const nextLeft = Math.max(0, stock - nextSold);
      return { ...entry, left: nextLeft, sold: nextSold };
    });
    const nextSummary = getSizeStockSummary(nextEntries);

    const { error } = await supabase
      .from('products')
      .update({
        Stock: nextSummary.totalStock,
        size_stock: nextEntries,
        Items_Sold: nextSummary.totalSold,
        pieces: nextSummary.totalLeft,
        sold: nextSummary.totalSold,
        Status: resolveNextProductStatus((product as any).Status ?? (product as any).status ?? 'Active', nextSummary.totalLeft),
      })
      .eq('Product_ID', productId);

    if (error) throw error;
  } catch (error) {
    console.error('Error updating product size stock:', error);
    throw error;
  }
}

// ==================== ORDERS ====================

export async function getOrders(): Promise<Order[]> {
  if (!supabase) {
    // Fallback to localStorage
    const saved = localStorage.getItem('flex_orders');
    const parsed = saved ? JSON.parse(saved) : [];
    return (Array.isArray(parsed) ? parsed : []).map((order: any) => ({
      ...order,
      status: normalizeOrderStatus(order.status),
      items: normalizeOrderItems(order.items || []),
    }));
  }

  try {
    const { data: orders, error: ordersError } = await supabase
      .from('orders')
      .select('*')
      .order('date', { ascending: false });

    if (ordersError) throw ordersError;

    // Fetch order items for each order
    const ordersWithItems = await Promise.all(
      (orders || []).map(async (order: any) => {
        const { data: items, error: itemsError } = await supabase
          .from('order_items')
          .select('*')
          .eq('order_id', order.id);

        if (itemsError) throw itemsError;

        return {
          id: order.id,
          customerName: order.customer_name,
          customerEmail: order.customer_email,
          customerPhone: order.customer_phone,
          governorate: order.governorate,
          district: order.district,
          village: order.village,
          addressDetails: order.address_details,
          items: (items || []).map((item: any) => ({
            productId: item.product_id,
            productName: item.product_name,
            quantity: item.quantity,
            size: item.size,
            price: parseFloat(item.price),
          })),
          total: parseFloat(order.total),
          deliveryFee: order.delivery_fee != null ? Math.max(0, Number(order.delivery_fee)) : undefined,
          status: normalizeOrderStatus(order.status),
          date: order.date,
        };
      })
    );

    // Keep fallback cache aligned with database to avoid stale rollback on refresh.
    localStorage.setItem('flex_orders', JSON.stringify(ordersWithItems));
    return ordersWithItems;
  } catch (error) {
    console.error('Error fetching orders:', error);
    // Fallback to localStorage
    const saved = localStorage.getItem('flex_orders');
    return saved ? JSON.parse(saved) : [];
  }
}

export async function saveOrder(order: Order): Promise<void> {
  if (!supabase) {
    // Fallback to localStorage
    const saved = localStorage.getItem('flex_orders');
    const orders = saved ? JSON.parse(saved) : [];
    const normalizedOrder = {
      ...order,
      status: normalizeOrderStatus(order.status),
      items: normalizeOrderItems(order.items || []),
    };
    orders.unshift(normalizedOrder);
    localStorage.setItem('flex_orders', JSON.stringify(orders));
    const reservationIds = (normalizedOrder.items || [])
      .map((item) => String((item as any).reservationId || '').trim())
      .filter(Boolean);

    if (reservationIds.length > 0) {
      try {
        await commitCheckoutReservations(normalizedOrder.id, reservationIds);
      } catch (reservationError) {
        localStorage.setItem('flex_orders', JSON.stringify(orders.filter((entry: Order) => entry.id !== normalizedOrder.id)));
        throw reservationError;
      }
    }

    await notifyAdminOrderCreated(normalizedOrder);
    await notifyCustomerOrderReceived(normalizedOrder);
    return;
  }

  try {
    // Insert order. No .select() here: guests can INSERT a pending order but cannot SELECT
    // orders (admin-only RLS policy) -- requesting the row back via RETURNING re-checks the
    // SELECT policy too, which would make a perfectly valid guest insert throw a misleading
    // "row violates row-level security policy" error even though the insert itself succeeded.
    const { error: orderError } = await supabase
      .from('orders')
      .insert({
        id: order.id,
        customer_name: order.customerName,
        customer_email: order.customerEmail,
        customer_phone: order.customerPhone,
        governorate: order.governorate,
        district: order.district,
        village: order.village,
        address_details: order.addressDetails,
        total: order.total,
        delivery_fee: Math.max(0, Number(order.deliveryFee ?? 0)),
        status: persistOrderStatusForDatabase(order.status),
        date: order.date,
        // Binds the order to this checkout's reservation session so only the shopper who
        // created it can trigger cleanup_failed_checkout_order for it (see migration 023).
        reservation_session_id: getReservationSessionId(),
      });

    if (orderError) throw orderError;

    // Insert order items
    if (order.items && order.items.length > 0) {
      const itemsToInsert = order.items.map((item) => {
        // Validation: ensure non-null/undefined values for required columns
        const productId = String(item.productId || '').trim();
        if (!productId) {
          throw new Error('Order item is missing a valid productId.');
        }

        return {
          order_id: order.id,
          product_id: productId,
          product_name: String(item.productName || item.productId || 'Unknown Item').trim(),
          quantity: Math.max(1, Number(item.quantity) || 1),
          size: String(item.size || 'N/A').trim(),
          price: Number(item.price) || 0,
          reservation_id: item.reservationId || null,
        };
      });

      console.log('DEBUG: Attempting to insert order_items payload:', JSON.stringify(itemsToInsert, null, 2));

      // Same RETURNING/RLS gotcha as the orders insert above: no .select() -- order_items is
      // also admin-only to SELECT, so a guest's otherwise-valid insert would fail on RETURNING.
      const { error: itemsError } = await supabase
        .from('order_items')
        .insert(itemsToInsert);

      if (itemsError) {
        console.error('CRITICAL: Supabase order_items insertion failed.', {
          error: itemsError,
          payload: itemsToInsert,
          details: itemsError.details,
          hint: itemsError.hint,
          message: itemsError.message,
          code: itemsError.code
        });
        throw itemsError;
      }

      console.log('SUCCESS: Order items inserted successfully:', itemsToInsert.length, 'item(s)');
    }

    const normalizedOrder = {
      ...order,
      status: normalizeOrderStatus(order.status),
      items: normalizeOrderItems(order.items || []),
    };

    const reservationIds = (normalizedOrder.items || [])
      .map((item) => String((item as any).reservationId || '').trim())
      .filter(Boolean);

    if (reservationIds.length > 0) {
      try {
        await commitCheckoutReservations(normalizedOrder.id, reservationIds);
      } catch (reservationError) {
        // Orders are admin-only to DELETE directly once RLS is locked down (see migration 016),
        // so the rollback for a failed checkout goes through a narrow SECURITY DEFINER RPC that
        // only ever deletes a still-pending order by its own id.
        const { error: cleanupError } = await supabase.rpc('cleanup_failed_checkout_order', {
          p_order_id: normalizedOrder.id,
          p_session_id: getReservationSessionId(),
        });
        if (cleanupError) {
          console.warn('Unable to clean up failed checkout order:', cleanupError);
        }
        throw reservationError;
      }
    }

    await notifyAdminOrderCreated(normalizedOrder);
    await notifyCustomerOrderReceived(normalizedOrder);
  } catch (error) {
    console.error('CRITICAL: Error saving order to database:', error);
    if (error && typeof error === 'object') {
      const e = error as any;
      console.error('Error Details:', {
        message: e.message,
        details: e.details,
        hint: e.hint,
        code: e.code
      });
    }
    throw error;
  }
}

export async function updateOrderStatus(
  orderId: string,
  status: 'pending' | 'dispatched' | 'delivered' | 'canceled' | 'shipped' | 'cancelled'
): Promise<void> {
  const normalizedStatus = normalizeOrderStatus(status);

  if (!supabase) {
    // Fallback to localStorage
    const saved = localStorage.getItem('flex_orders');
    const orders = saved ? JSON.parse(saved) : [];
    const order = orders.find((o: Order) => o.id === orderId);
    if (order) {
      const previousStatus = normalizeOrderStatus(order.status);
      if (previousStatus === normalizedStatus) return;

      if (normalizedStatus === 'dispatched' && previousStatus !== 'pending') {
        if (previousStatus === 'dispatched') return;
        throw new Error(`Order ${orderId} cannot be dispatched from status ${previousStatus}.`);
      }

      if (normalizedStatus === 'canceled' && previousStatus === 'canceled') return;

      if (normalizedStatus === 'canceled') {
        const savedProducts = localStorage.getItem('flex_products');
        const products: Product[] = savedProducts ? JSON.parse(savedProducts) : [];
        const restoredProducts: Product[] = products.map((product) => ({
          ...product,
          sizeStock: Array.isArray(product.sizeStock) ? product.sizeStock.map((entry) => ({ ...entry })) : product.sizeStock,
        }));

        for (const item of normalizeOrderItems(order.items || [])) {
          const productIndex = restoredProducts.findIndex((candidate) => String(candidate.Product_ID || '').trim() === item.productId);
          if (productIndex < 0) continue;
          restoredProducts[productIndex] = applyLocalProductStockDelta(restoredProducts[productIndex], item.size, item.quantity);
        }

        localStorage.setItem('flex_products', JSON.stringify(restoredProducts));

        const reservations = readLocalReservations().map((row) => {
          if (String(row.orderId || '') !== orderId) return row;
          if (row.status !== 'confirmed' && row.status !== 'active') return row;
          return {
            ...row,
            status: 'released',
            releasedAt: new Date().toISOString(),
          } as StockReservation;
        });
        writeLocalReservations(reservations);

        try {
          await recalculateFinancialMetrics();
        } catch (metricsError) {
          console.warn('Unable to refresh local financial metrics after cancellation:', metricsError);
        }
      }

      order.status = normalizedStatus;
      localStorage.setItem('flex_orders', JSON.stringify(orders));

      if (normalizedStatus === 'dispatched') {
        await notifyCustomerOrderDispatched({ ...order, status: 'dispatched' });
      }

      if (normalizedStatus === 'canceled') {
        await notifyCustomerOrderCanceled({ ...order, status: 'canceled' });
      }
    }
    return;
  }

  try {
    const { data: existingOrder, error: fetchError } = await supabase
      .from('orders')
      .select('*')
      .eq('id', orderId)
      .single();

    if (fetchError) throw fetchError;
    if (!existingOrder) throw new Error(`Order ${orderId} was not found.`);
    const previousStatus = normalizeOrderStatus(existingOrder.status);
    if (previousStatus === normalizedStatus) return;

    const mapOrderRowToOrder = async (row: any): Promise<Order> => {
      const { data: itemRows } = await supabase
        .from('order_items')
        .select('product_id,product_name,size,quantity,price,reservation_id')
        .eq('order_id', orderId);

      return {
        id: String(row.id),
        customerName: String(row.customer_name || ''),
        customerEmail: String(row.customer_email || ''),
        customerPhone: String(row.customer_phone || ''),
        governorate: String(row.governorate || ''),
        district: String(row.district || ''),
        village: String(row.village || ''),
        addressDetails: String(row.address_details || ''),
        items: (itemRows || []).map((itemRow: any) => ({
          productId: String(itemRow.product_id || ''),
          productName: String(itemRow.product_name || itemRow.product_id || ''),
          quantity: Math.max(0, Number(itemRow.quantity || 0)),
          size: String(itemRow.size || ''),
          price: Math.max(0, Number(itemRow.price || 0)),
          reservationId: itemRow.reservation_id ? String(itemRow.reservation_id) : undefined,
        })),
        total: Math.max(0, Number(row.total || 0)),
        deliveryFee: row.delivery_fee != null ? Math.max(0, Number(row.delivery_fee)) : undefined,
        status: normalizeOrderStatus(row.status),
        date: String(row.date || new Date().toISOString()),
      };
    };

    if (normalizedStatus === 'dispatched') {
      if (previousStatus !== 'pending') {
        throw new Error(`Order ${orderId} cannot be dispatched from status ${previousStatus}.`);
      }

      // Atomic idempotent status transition: only one caller can claim pending -> shipped.
      const { data: transitionedOrder, error: transitionError } = await supabase
        .from('orders')
        .update({ status: persistOrderStatusForDatabase('dispatched') })
        .eq('id', orderId)
        .eq('status', 'pending')
        .select('*')
        .maybeSingle();

      if (transitionError) throw transitionError;
      if (!transitionedOrder) {
        // Another request has already dispatched this order.
        return;
      }
      const dispatchOrder = await mapOrderRowToOrder(transitionedOrder);
      await notifyCustomerOrderDispatched({ ...dispatchOrder, status: 'dispatched' });
      return;
    }

    if (normalizedStatus === 'canceled') {
      if (previousStatus === 'canceled') {
        return;
      }

      const { data: transitionedOrder, error: transitionError } = await supabase
        .from('orders')
        .update({ status: persistOrderStatusForDatabase('canceled') })
        .eq('id', orderId)
        .in('status', ['pending', 'shipped', 'dispatched', 'delivered'])
        .select('*')
        .maybeSingle();

      if (transitionError) throw transitionError;
      if (!transitionedOrder) return;

      // Stock restoration and releasing any open reservations are both handled by the
      // apply_order_cancel_stock_restore trigger on `orders` (migration 011), which fires
      // automatically as part of the status update above -- for every previous status
      // (pending/dispatched/shipped/delivered) and for both size-stock and flat-stock products.
      // A second, manual refund used to run here too, on top of the trigger's own restore,
      // which double-refunded stock on already-dispatched orders. The trigger is the single
      // source of truth now; do not duplicate its logic here.

      try {
        await recalculateFinancialMetrics();
      } catch (metricsError) {
        console.warn('Unable to refresh financial metrics after cancellation:', metricsError);
      }

      try {
        const canceledOrder = await mapOrderRowToOrder(transitionedOrder);
        await notifyCustomerOrderCanceled({ ...canceledOrder, status: 'canceled' });
      } catch (cancelMailError) {
        console.warn('Cancel email failed after order cancellation:', cancelMailError);
      }
      return;
    }

    const { error } = await supabase
      .from('orders')
      .update({ status: normalizedStatus })
      .eq('id', orderId);

    if (error) throw error;
  } catch (error) {
    console.error('Error updating order status:', error);
    throw error;
  }
}

export async function deleteOrder(orderId: string): Promise<void> {
  if (!supabase) {
    // Fallback to localStorage
    const saved = localStorage.getItem('flex_orders');
    const orders = saved ? JSON.parse(saved) : [];
    const filtered = orders.filter((o: Order) => o.id !== orderId);
    localStorage.setItem('flex_orders', JSON.stringify(filtered));
    return;
  }

  try {
    // Order items will be deleted automatically due to CASCADE
    const { error } = await supabase
      .from('orders')
      .delete()
      .eq('id', orderId);

    if (error) throw error;
  } catch (error) {
    console.error('Error deleting order:', error);
    throw error;
  }
}

// ==================== DELIVERY SETTINGS & ADMIN ORDER EDITING ====================

const DELIVERY_SETTINGS_STORAGE_KEY = 'flex_delivery_settings';

export const DEFAULT_DELIVERY_SETTINGS: DeliverySettings = {
  deliveryFee: 5,
  freeDeliveryThreshold: null,
};

function normalizeDeliverySettings(row: any): DeliverySettings {
  const fee = Number(row?.deliveryFee ?? row?.delivery_fee);
  const thresholdRaw = row?.freeDeliveryThreshold ?? row?.free_delivery_threshold;
  const threshold = thresholdRaw === null || thresholdRaw === undefined || thresholdRaw === '' ? null : Number(thresholdRaw);
  return {
    deliveryFee: Number.isFinite(fee) && fee >= 0 ? fee : DEFAULT_DELIVERY_SETTINGS.deliveryFee,
    freeDeliveryThreshold: threshold !== null && Number.isFinite(threshold) && threshold >= 0 ? threshold : null,
  };
}

/** Delivery charge for a given items subtotal under the current settings (0 when the free-delivery threshold is met). */
export function computeDeliveryFee(itemsSubtotal: number, settings: DeliverySettings): number {
  const subtotal = Math.max(0, Number(itemsSubtotal || 0));
  if (settings.freeDeliveryThreshold !== null && subtotal >= settings.freeDeliveryThreshold) return 0;
  return Math.max(0, Number(settings.deliveryFee || 0));
}

export async function getDeliverySettings(): Promise<DeliverySettings> {
  if (!supabase) {
    try {
      const raw = localStorage.getItem(DELIVERY_SETTINGS_STORAGE_KEY);
      return raw ? normalizeDeliverySettings(JSON.parse(raw)) : { ...DEFAULT_DELIVERY_SETTINGS };
    } catch {
      return { ...DEFAULT_DELIVERY_SETTINGS };
    }
  }

  try {
    const { data, error } = await supabase
      .from('store_settings')
      .select('delivery_fee, free_delivery_threshold')
      .eq('id', 'global')
      .maybeSingle();

    if (error) throw error;

    const settings = data ? normalizeDeliverySettings(data) : { ...DEFAULT_DELIVERY_SETTINGS };
    try {
      localStorage.setItem(DELIVERY_SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    } catch { /* Ignore localStorage failures silently. */ }
    return settings;
  } catch (error) {
    console.error('Error fetching delivery settings:', error);
    try {
      const raw = localStorage.getItem(DELIVERY_SETTINGS_STORAGE_KEY);
      if (raw) return normalizeDeliverySettings(JSON.parse(raw));
    } catch { /* fall through to defaults */ }
    return { ...DEFAULT_DELIVERY_SETTINGS };
  }
}

export async function saveDeliverySettings(settings: DeliverySettings): Promise<DeliverySettings> {
  const normalized = normalizeDeliverySettings(settings);

  if (!supabase) {
    localStorage.setItem(DELIVERY_SETTINGS_STORAGE_KEY, JSON.stringify(normalized));
    return normalized;
  }

  const { error } = await supabase
    .from('store_settings')
    .upsert({
      id: 'global',
      delivery_fee: normalized.deliveryFee,
      free_delivery_threshold: normalized.freeDeliveryThreshold,
    }, { onConflict: 'id' });

  if (error) {
    console.error('Error saving delivery settings:', error);
    throw new Error(String(error.message || 'Failed to save delivery settings.'));
  }

  try {
    localStorage.setItem(DELIVERY_SETTINGS_STORAGE_KEY, JSON.stringify(normalized));
  } catch { /* Ignore localStorage failures silently. */ }
  return normalized;
}

/** Remove one product+size line from a pending order; restores stock, releases reservations, and recomputes the total. */
export async function adminRemoveOrderItem(orderId: string, productId: string, size: string): Promise<void> {
  const normalizedProductId = String(productId || '').trim();
  const normalizedSize = String(size || '').trim();

  if (!supabase) {
    const saved = localStorage.getItem('flex_orders');
    const orders: Order[] = saved ? JSON.parse(saved) : [];
    const orderIndex = orders.findIndex((o) => o.id === orderId);
    if (orderIndex < 0) throw new Error(`Order ${orderId} was not found.`);
    const order = orders[orderIndex];
    if (normalizeOrderStatus(order.status) !== 'pending') throw new Error('Only pending orders can be edited.');

    const items = normalizeOrderItems(order.items || []);
    const matchesLine = (item: Order['items'][number]) =>
      item.productId === normalizedProductId && item.size.toUpperCase() === normalizedSize.toUpperCase();
    const removed = items.filter(matchesLine);
    const remaining = items.filter((item) => !matchesLine(item));
    if (removed.length === 0) throw new Error('This item is no longer part of the order.');
    if (remaining.length === 0) throw new Error('An order must keep at least one item. Cancel the order instead.');

    // Put the removed units back into sellable local stock (checkout committed them).
    const savedProducts = localStorage.getItem('flex_products');
    const products: Product[] = savedProducts ? JSON.parse(savedProducts) : [];
    const removedQty = removed.reduce((acc, item) => acc + item.quantity, 0);
    const productIndex = products.findIndex((candidate) => String(candidate.Product_ID || '').trim() === normalizedProductId);
    if (productIndex >= 0) {
      products[productIndex] = applyLocalProductStockDelta(products[productIndex], normalizedSize, removedQty);
      localStorage.setItem('flex_products', JSON.stringify(products));
    }

    const removedReservationIds = new Set(
      removed.map((item) => String(item.reservationId || '').trim()).filter(Boolean)
    );
    if (removedReservationIds.size > 0) {
      writeLocalReservations(readLocalReservations().map((row) => (
        removedReservationIds.has(row.id) && (row.status === 'active' || row.status === 'confirmed')
          ? { ...row, status: 'released' as const }
          : row
      )));
    }

    const previousSubtotal = items.reduce((acc, item) => acc + item.quantity * item.price, 0);
    const deliveryFee = Math.max(0, Number(order.deliveryFee ?? Math.max(0, Number(order.total || 0) - previousSubtotal)));
    const itemsSubtotal = remaining.reduce((acc, item) => acc + item.quantity * item.price, 0);
    orders[orderIndex] = { ...order, items: remaining, deliveryFee, total: itemsSubtotal + deliveryFee };
    localStorage.setItem('flex_orders', JSON.stringify(orders));
    return;
  }

  const { error } = await supabase.rpc('admin_remove_order_item', {
    p_order_id: orderId,
    p_product_id: normalizedProductId,
    p_size: normalizedSize,
  });

  if (error) {
    console.error('Error removing order item:', error);
    throw new Error(String(error.message || 'Failed to remove the item from this order.'));
  }
}

/** Change a pending order's delivery fee (0 = free/hand delivery) and recompute its total. */
export async function adminSetOrderDeliveryFee(orderId: string, deliveryFee: number): Promise<void> {
  const fee = Math.max(0, Number(deliveryFee || 0));

  if (!supabase) {
    const saved = localStorage.getItem('flex_orders');
    const orders: Order[] = saved ? JSON.parse(saved) : [];
    const orderIndex = orders.findIndex((o) => o.id === orderId);
    if (orderIndex < 0) throw new Error(`Order ${orderId} was not found.`);
    const order = orders[orderIndex];
    if (normalizeOrderStatus(order.status) !== 'pending') throw new Error('Only pending orders can be edited.');

    const itemsSubtotal = normalizeOrderItems(order.items || []).reduce((acc, item) => acc + item.quantity * item.price, 0);
    orders[orderIndex] = { ...order, deliveryFee: fee, total: itemsSubtotal + fee };
    localStorage.setItem('flex_orders', JSON.stringify(orders));
    return;
  }

  const { error } = await supabase.rpc('admin_set_order_delivery_fee', {
    p_order_id: orderId,
    p_delivery_fee: fee,
  });

  if (error) {
    console.error('Error updating order delivery fee:', error);
    throw new Error(String(error.message || 'Failed to update the delivery fee for this order.'));
  }
}

// ==================== FINANCIAL METRICS ====================

function buildFinancialMetricsFromOrderHistory(
  orders: Array<{ id: string; status?: string }>,
  orderItems: Array<{ product_id: string; product_name?: string; quantity: number; price: number; order_id: string }>,
  products: any[]
): FinancialMetric[] {
  const completedOrderIds = new Set(
    orders
      .filter((o) => {
        const normalized = normalizeOrderStatus(o.status);
        return normalized === 'dispatched' || normalized === 'delivered';
      })
      .map((o) => String(o.id))
  );

  const costByProductId = new Map<string, number>();
  for (const p of products) {
    const id = String(p.Product_ID || p.id || '').trim();
    if (!id) continue;
    const cost = Math.max(0, toNumberOrNull(p.Cost ?? p.cost) ?? 0);
    costByProductId.set(id, cost);
  }

  const grouped = new Map<string, { productName: string; itemsSold: number; revenue: number }>();
  for (const item of orderItems) {
    const orderId = String(item.order_id || '');
    if (!completedOrderIds.has(orderId)) continue;

    const productId = String(item.product_id || '').trim();
    if (!productId) continue;

    const qty = Math.max(0, toNumberOrNull(item.quantity) ?? 0);
    const price = Math.max(0, toNumberOrNull(item.price) ?? 0);
    const productName = String(item.product_name || productId).trim() || productId;

    const current = grouped.get(productId) || { productName, itemsSold: 0, revenue: 0 };
    current.itemsSold += qty;
    current.revenue += qty * price;
    if (!current.productName && productName) current.productName = productName;
    grouped.set(productId, current);
  }

  return Array.from(grouped.entries()).map(([productId, row]) => {
    const itemCost = costByProductId.get(productId) ?? 0;
    const itemPrice = row.itemsSold > 0 ? row.revenue / row.itemsSold : 0;
    const netProfit = row.revenue - (itemCost * row.itemsSold);

    return {
      productId,
      productName: row.productName || productId,
      itemsSold: row.itemsSold,
      itemPrice,
      itemCost,
      revenue: row.revenue,
      netProfit,
      calculatedAt: new Date().toISOString(),
    };
  });
}

function buildTotalsFromMetrics(metrics: FinancialMetric[]): FinancialTotals {
  return {
    totalRevenue: metrics.reduce((acc, row) => acc + row.revenue, 0),
    totalNetProfit: metrics.reduce((acc, row) => acc + row.netProfit, 0),
    calculatedAt: new Date().toISOString(),
  };
}

export async function recalculateFinancialMetrics(): Promise<FinancialMetric[]> {
  if (!supabase) {
    const savedOrders = localStorage.getItem('flex_orders');
    const savedProducts = localStorage.getItem('flex_products');
    const orders: Order[] = savedOrders ? JSON.parse(savedOrders) : [];
    const products: Product[] = savedProducts ? JSON.parse(savedProducts) : [];

    const metrics = buildFinancialMetricsFromOrderHistory(
      orders.map((o) => ({ id: o.id, status: o.status })),
      orders.flatMap((o) => (o.items || []).map((it) => ({
        product_id: it.productId,
        product_name: it.productName,
        quantity: it.quantity,
        price: it.price,
        order_id: o.id,
      }))),
      products.map((p) => ({ Product_ID: p.Product_ID, Cost: p.cost }))
    );

    localStorage.setItem('flex_financial_metrics', JSON.stringify(metrics));
    localStorage.setItem('flex_financial_totals', JSON.stringify(buildTotalsFromMetrics(metrics)));
    return metrics;
  }

  try {
    // Preferred path: let database function calculate from historical order_items.
    const { error: rpcError } = await supabase.rpc('refresh_product_financial_metrics');
    if (rpcError) {
      console.warn('refresh_product_financial_metrics RPC failed, using client-side fallback:', rpcError.message);

      const [{ data: ordersRows, error: ordersError }, { data: itemRows, error: itemsError }, { data: productRows, error: productError }] = await Promise.all([
        supabase.from('orders').select('id,status'),
        supabase.from('order_items').select('order_id,product_id,product_name,quantity,price'),
        supabase.from('products').select('Product_ID,Cost,cost'),
      ]);

      if (ordersError) throw ordersError;
      if (itemsError) throw itemsError;
      if (productError) throw productError;

      const fallbackMetrics = buildFinancialMetricsFromOrderHistory(
        (ordersRows || []) as Array<{ id: string; status?: string }>,
        (itemRows || []) as Array<{ product_id: string; product_name?: string; quantity: number; price: number; order_id: string }>,
        productRows || []
      ).filter((m) => Boolean(m.productId));

      if (fallbackMetrics.length > 0) {
        const { error: fallbackUpsertError } = await supabase
          .from('product_financial_metrics')
          .upsert(
            fallbackMetrics.map((m) => ({
              product_id: m.productId,
              name_of_product: m.productName,
              items_sold: m.itemsSold,
              item_price: m.itemPrice,
              item_cost: m.itemCost,
              item_revenue: m.revenue,
              net_profit: m.netProfit,
              calculated_at: m.calculatedAt,
            })),
            { onConflict: 'product_id' }
          );
        if (fallbackUpsertError) throw fallbackUpsertError;
      }
    }

    const { data: stored, error: fetchError } = await supabase
      .from('product_financial_metrics')
      .select('*')
      .order('product_id', { ascending: true });

    if (fetchError) throw fetchError;

    const storedMetrics = (stored || []).map((row: any) => ({
      productId: String(row.product_id || ''),
      productName: String(row.name_of_product || row.product_name || row.product_id || ''),
      itemsSold: Math.max(0, toNumberOrNull(row.items_sold) ?? 0),
      itemPrice: Math.max(0, toNumberOrNull(row.item_price) ?? 0),
      itemCost: Math.max(0, toNumberOrNull(row.item_cost) ?? 0),
      revenue: Math.max(0, toNumberOrNull(row.item_revenue) ?? 0),
      netProfit: toNumberOrNull(row.net_profit) ?? 0,
      calculatedAt: row.calculated_at || new Date().toISOString(),
    }));

    const totals = buildTotalsFromMetrics(storedMetrics);
    try {
      const { error: totalsUpsertError } = await supabase
        .from('financial_dashboard_totals')
        .upsert(
          {
            id: 'global',
            total_revenue: totals.totalRevenue,
            total_net_profit: totals.totalNetProfit,
            calculated_at: totals.calculatedAt,
          },
          { onConflict: 'id' }
        );
      if (totalsUpsertError) throw totalsUpsertError;
    } catch (totalsError) {
      console.warn('Unable to upsert financial totals row:', totalsError);
    }

    localStorage.setItem('flex_financial_totals', JSON.stringify(totals));
    return storedMetrics;
  } catch (error) {
    console.error('Error recalculating financial metrics:', error);
    throw error;
  }
}

export async function getFinancialDashboardTotals(): Promise<FinancialTotals | null> {
  if (!supabase) {
    const saved = localStorage.getItem('flex_financial_totals');
    return saved ? JSON.parse(saved) : null;
  }

  try {
    const { data, error } = await supabase
      .from('financial_dashboard_totals')
      .select('*')
      .eq('id', 'global')
      .maybeSingle();

    if (error) throw error;
    if (!data) return null;

    return {
      totalRevenue: Math.max(0, toNumberOrNull((data as any).total_revenue) ?? 0),
      totalNetProfit: toNumberOrNull((data as any).total_net_profit) ?? 0,
      calculatedAt: (data as any).calculated_at || new Date().toISOString(),
    };
  } catch (error) {
    console.error('Error fetching financial dashboard totals:', error);
    return null;
  }
}

function restoreLocalOrderStockFromItems(product: Product, items: Order['items']): Product {
  let nextProduct = product;
  for (const item of normalizeOrderItems(items || [])) {
    nextProduct = applyLocalProductStockDelta(nextProduct, item.size, item.quantity);
  }
  return nextProduct;
}

// ==================== EDIT THEME: ANNOUNCEMENTS / HERO SLIDES / HOMEPAGE SECTIONS ====================

const LOCAL_ANNOUNCEMENTS_KEY = 'flex_announcements';
const LOCAL_HERO_SLIDES_KEY = 'flex_hero_slides';
const LOCAL_HOMEPAGE_SECTIONS_KEY = 'flex_homepage_sections';

const DEFAULT_HOMEPAGE_SECTIONS: HomepageSectionSetting[] = [
  { id: 'landing_hero', sectionKey: 'landing_hero', title: 'Fresh on the wall', subtitle: null, isVisible: true, sortOrder: 0, settings: { source: 'newest', count: 7 } },
  { id: 'landing_rail', sectionKey: 'landing_rail', title: 'Hanging now', subtitle: 'Clothes', isVisible: true, sortOrder: 1, settings: { categories: ['Tops', 'Pants'], count: 16 } },
  { id: 'landing_3d', sectionKey: 'landing_3d', title: 'Walk through the FLEX store in 3D', subtitle: 'Shoes by size on the walls, clothes on the rails, and a basket in your hand.', isVisible: true, sortOrder: 2, settings: {} },
  { id: 'landing_grid', sectionKey: 'landing_grid', title: 'Shop FLEX', subtitle: 'Everything in store', isVisible: true, sortOrder: 3, settings: { filters: ['Shoes', 'Clothes', 'Accessories', 'Underwear', 'Socks'] } },
  { id: 'featured_products', sectionKey: 'featured_products', title: 'Featured Products', subtitle: 'Hand-picked gear from the current catalog', isVisible: false, sortOrder: 10 },
  { id: 'new_arrivals', sectionKey: 'new_arrivals', title: 'New Arrivals', subtitle: 'The latest additions to Flex Fits', isVisible: false, sortOrder: 11 },
  { id: 'best_sellers', sectionKey: 'best_sellers', title: 'Best Sellers', subtitle: 'Customer favorites', isVisible: false, sortOrder: 12 },
  { id: 'sale_collection', sectionKey: 'sale_collection', title: 'Sale Collection', subtitle: 'Limited-time discounted gear', isVisible: false, sortOrder: 13 },
  { id: 'brand_highlights', sectionKey: 'brand_highlights', title: 'Brand Highlights', subtitle: 'Shop by your favorite brand', isVisible: false, sortOrder: 14 },
];
export { DEFAULT_HOMEPAGE_SECTIONS };

function readLocalJsonArray<T>(key: string): T[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalJsonArray<T>(key: string, rows: T[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(rows));
  } catch {
    // Ignore localStorage failures to avoid breaking the theme editor.
  }
}

function generateLocalId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function rowToAnnouncement(row: any): Announcement {
  return {
    id: String(row.id),
    text: String(row.text || ''),
    linkUrl: row.link_url ?? row.linkUrl ?? null,
    isActive: Boolean(row.is_active ?? row.isActive ?? true),
    sortOrder: Math.max(0, Math.floor(Number(row.sort_order ?? row.sortOrder ?? 0))),
    createdAt: row.created_at ?? row.createdAt,
    updatedAt: row.updated_at ?? row.updatedAt,
  };
}

function rowToHeroSlide(row: any): HeroSlide {
  return {
    id: String(row.id),
    title: row.title ?? null,
    subtitle: row.subtitle ?? null,
    desktopImageUrl: String(row.desktop_image_url ?? row.desktopImageUrl ?? ''),
    mobileImageUrl: row.mobile_image_url ?? row.mobileImageUrl ?? null,
    buttonText: row.button_text ?? row.buttonText ?? null,
    buttonLink: row.button_link ?? row.buttonLink ?? null,
    isActive: Boolean(row.is_active ?? row.isActive ?? true),
    sortOrder: Math.max(0, Math.floor(Number(row.sort_order ?? row.sortOrder ?? 0))),
    createdAt: row.created_at ?? row.createdAt,
    updatedAt: row.updated_at ?? row.updatedAt,
  };
}

function rowToHomepageSectionSetting(row: any): HomepageSectionSetting {
  return {
    id: String(row.id),
    sectionKey: String(row.section_key ?? row.sectionKey ?? ''),
    title: String(row.title || ''),
    subtitle: row.subtitle ?? null,
    isVisible: Boolean(row.is_visible ?? row.isVisible ?? true),
    sortOrder: Math.max(0, Math.floor(Number(row.sort_order ?? row.sortOrder ?? 0))),
    tagId: row.tag_id ?? row.tagId ?? null,
    createdAt: row.created_at ?? row.createdAt,
    updatedAt: row.updated_at ?? row.updatedAt,
    settings: row.settings && typeof row.settings === 'object' ? row.settings : {},
  };
}

function rowToTag(row: any): Tag {
  return {
    id: String(row.id),
    name: String(row.name || ''),
    slug: String(row.slug || ''),
    createdAt: row.created_at ?? row.createdAt,
  };
}

function slugifyTagName(name: string): string {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || `tag-${Date.now()}`;
}

function sortBySortOrder<T extends { sortOrder: number }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => a.sortOrder - b.sortOrder);
}

// ---- Announcements ----

export async function getAnnouncements(): Promise<Announcement[]> {
  if (!supabase) {
    return sortBySortOrder(readLocalJsonArray<Announcement>(LOCAL_ANNOUNCEMENTS_KEY));
  }
  const { data, error } = await supabase.from('announcements').select('*').order('sort_order', { ascending: true });
  if (error) throw error;
  return (data || []).map(rowToAnnouncement);
}

export async function getActiveAnnouncements(): Promise<Announcement[]> {
  const all = await getAnnouncements();
  return all.filter((a) => a.isActive);
}

export async function createAnnouncement(input: { text: string; linkUrl?: string | null }): Promise<Announcement> {
  const text = String(input.text || '').trim();
  if (!text) throw new Error('Announcement text is required.');
  const linkUrl = String(input.linkUrl || '').trim() || null;

  if (!supabase) {
    const rows = readLocalJsonArray<Announcement>(LOCAL_ANNOUNCEMENTS_KEY);
    const nextSortOrder = rows.length > 0 ? Math.max(...rows.map((r) => r.sortOrder)) + 1 : 0;
    const created: Announcement = {
      id: generateLocalId('ann'),
      text,
      linkUrl,
      isActive: true,
      sortOrder: nextSortOrder,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    writeLocalJsonArray(LOCAL_ANNOUNCEMENTS_KEY, [...rows, created]);
    return created;
  }

  const { data: existing } = await supabase.from('announcements').select('sort_order').order('sort_order', { ascending: false }).limit(1);
  const nextSortOrder = existing && existing.length > 0 ? Math.max(0, Number((existing[0] as any).sort_order || 0)) + 1 : 0;

  const { data, error } = await supabase
    .from('announcements')
    .insert({ text, link_url: linkUrl, is_active: true, sort_order: nextSortOrder })
    .select('*')
    .single();
  if (error) throw error;
  return rowToAnnouncement(data);
}

export async function updateAnnouncement(id: string, patch: Partial<Pick<Announcement, 'text' | 'linkUrl' | 'isActive' | 'sortOrder'>>): Promise<void> {
  if (patch.text !== undefined && !String(patch.text || '').trim()) {
    throw new Error('Announcement text is required.');
  }

  if (!supabase) {
    const rows = readLocalJsonArray<Announcement>(LOCAL_ANNOUNCEMENTS_KEY);
    const next = rows.map((row) => row.id === id ? {
      ...row,
      ...(patch.text !== undefined ? { text: String(patch.text).trim() } : {}),
      ...(patch.linkUrl !== undefined ? { linkUrl: patch.linkUrl || null } : {}),
      ...(patch.isActive !== undefined ? { isActive: patch.isActive } : {}),
      ...(patch.sortOrder !== undefined ? { sortOrder: patch.sortOrder } : {}),
      updatedAt: new Date().toISOString(),
    } : row);
    writeLocalJsonArray(LOCAL_ANNOUNCEMENTS_KEY, next);
    return;
  }

  const payload: Record<string, unknown> = {};
  if (patch.text !== undefined) payload.text = String(patch.text).trim();
  if (patch.linkUrl !== undefined) payload.link_url = patch.linkUrl || null;
  if (patch.isActive !== undefined) payload.is_active = patch.isActive;
  if (patch.sortOrder !== undefined) payload.sort_order = patch.sortOrder;

  const { error } = await supabase.from('announcements').update(payload).eq('id', id);
  if (error) throw error;
}

export async function deleteAnnouncement(id: string): Promise<void> {
  if (!supabase) {
    const rows = readLocalJsonArray<Announcement>(LOCAL_ANNOUNCEMENTS_KEY);
    writeLocalJsonArray(LOCAL_ANNOUNCEMENTS_KEY, rows.filter((row) => row.id !== id));
    return;
  }
  const { error } = await supabase.from('announcements').delete().eq('id', id);
  if (error) throw error;
}

export async function reorderAnnouncements(orderedIds: string[]): Promise<void> {
  if (!supabase) {
    const rows = readLocalJsonArray<Announcement>(LOCAL_ANNOUNCEMENTS_KEY);
    const indexById = new Map(orderedIds.map((id, index) => [id, index]));
    const next = rows.map((row) => indexById.has(row.id) ? { ...row, sortOrder: indexById.get(row.id) as number } : row);
    writeLocalJsonArray(LOCAL_ANNOUNCEMENTS_KEY, next);
    return;
  }
  await Promise.all(orderedIds.map((id, index) => supabase.from('announcements').update({ sort_order: index }).eq('id', id)));
}

// ---- Hero Slides ----

export async function getHeroSlides(): Promise<HeroSlide[]> {
  if (!supabase) {
    return sortBySortOrder(readLocalJsonArray<HeroSlide>(LOCAL_HERO_SLIDES_KEY));
  }
  const { data, error } = await supabase.from('hero_slides').select('*').order('sort_order', { ascending: true });
  if (error) throw error;
  return (data || []).map(rowToHeroSlide);
}

export async function getActiveHeroSlides(): Promise<HeroSlide[]> {
  const all = await getHeroSlides();
  return all.filter((s) => s.isActive);
}

export async function createHeroSlide(input: {
  title?: string | null;
  subtitle?: string | null;
  desktopImageUrl: string;
  mobileImageUrl?: string | null;
  buttonText?: string | null;
  buttonLink?: string | null;
}): Promise<HeroSlide> {
  const desktopImageUrl = String(input.desktopImageUrl || '').trim();
  if (!desktopImageUrl) throw new Error('Desktop image URL is required.');
  const buttonText = String(input.buttonText || '').trim() || null;
  const buttonLink = String(input.buttonLink || '').trim() || null;
  if (buttonText && !buttonLink) throw new Error('Button link is required when button text is set.');
  if (buttonLink && !buttonText) throw new Error('Button text is required when button link is set.');

  const base = {
    title: String(input.title || '').trim() || null,
    subtitle: String(input.subtitle || '').trim() || null,
    desktopImageUrl,
    mobileImageUrl: String(input.mobileImageUrl || '').trim() || null,
    buttonText,
    buttonLink,
  };

  if (!supabase) {
    const rows = readLocalJsonArray<HeroSlide>(LOCAL_HERO_SLIDES_KEY);
    const nextSortOrder = rows.length > 0 ? Math.max(...rows.map((r) => r.sortOrder)) + 1 : 0;
    const created: HeroSlide = {
      id: generateLocalId('hero'),
      ...base,
      isActive: true,
      sortOrder: nextSortOrder,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    writeLocalJsonArray(LOCAL_HERO_SLIDES_KEY, [...rows, created]);
    return created;
  }

  const { data: existing } = await supabase.from('hero_slides').select('sort_order').order('sort_order', { ascending: false }).limit(1);
  const nextSortOrder = existing && existing.length > 0 ? Math.max(0, Number((existing[0] as any).sort_order || 0)) + 1 : 0;

  const { data, error } = await supabase
    .from('hero_slides')
    .insert({
      title: base.title,
      subtitle: base.subtitle,
      desktop_image_url: base.desktopImageUrl,
      mobile_image_url: base.mobileImageUrl,
      button_text: base.buttonText,
      button_link: base.buttonLink,
      is_active: true,
      sort_order: nextSortOrder,
    })
    .select('*')
    .single();
  if (error) throw error;
  return rowToHeroSlide(data);
}

export async function updateHeroSlide(id: string, patch: Partial<{
  title: string | null;
  subtitle: string | null;
  desktopImageUrl: string;
  mobileImageUrl: string | null;
  buttonText: string | null;
  buttonLink: string | null;
  isActive: boolean;
  sortOrder: number;
}>): Promise<void> {
  if (patch.desktopImageUrl !== undefined && !String(patch.desktopImageUrl || '').trim()) {
    throw new Error('Desktop image URL is required.');
  }
  const nextButtonText = patch.buttonText !== undefined ? String(patch.buttonText || '').trim() || null : undefined;
  const nextButtonLink = patch.buttonLink !== undefined ? String(patch.buttonLink || '').trim() || null : undefined;
  // Callers (the theme editor form) always submit buttonText and buttonLink together, so
  // when both are present in the same patch we can validate the pair directly.
  if (nextButtonText !== undefined && nextButtonLink !== undefined) {
    if (nextButtonText && !nextButtonLink) throw new Error('Button link is required when button text is set.');
    if (nextButtonLink && !nextButtonText) throw new Error('Button text is required when button link is set.');
  }

  if (!supabase) {
    const rows = readLocalJsonArray<HeroSlide>(LOCAL_HERO_SLIDES_KEY);
    const next = rows.map((row) => row.id === id ? {
      ...row,
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.subtitle !== undefined ? { subtitle: patch.subtitle } : {}),
      ...(patch.desktopImageUrl !== undefined ? { desktopImageUrl: String(patch.desktopImageUrl).trim() } : {}),
      ...(patch.mobileImageUrl !== undefined ? { mobileImageUrl: patch.mobileImageUrl } : {}),
      ...(patch.buttonText !== undefined ? { buttonText: nextButtonText } : {}),
      ...(patch.buttonLink !== undefined ? { buttonLink: nextButtonLink } : {}),
      ...(patch.isActive !== undefined ? { isActive: patch.isActive } : {}),
      ...(patch.sortOrder !== undefined ? { sortOrder: patch.sortOrder } : {}),
      updatedAt: new Date().toISOString(),
    } : row);
    writeLocalJsonArray(LOCAL_HERO_SLIDES_KEY, next);
    return;
  }

  const payload: Record<string, unknown> = {};
  if (patch.title !== undefined) payload.title = patch.title;
  if (patch.subtitle !== undefined) payload.subtitle = patch.subtitle;
  if (patch.desktopImageUrl !== undefined) payload.desktop_image_url = String(patch.desktopImageUrl).trim();
  if (patch.mobileImageUrl !== undefined) payload.mobile_image_url = patch.mobileImageUrl;
  if (patch.buttonText !== undefined) payload.button_text = nextButtonText;
  if (patch.buttonLink !== undefined) payload.button_link = nextButtonLink;
  if (patch.isActive !== undefined) payload.is_active = patch.isActive;
  if (patch.sortOrder !== undefined) payload.sort_order = patch.sortOrder;

  const { error } = await supabase.from('hero_slides').update(payload).eq('id', id);
  if (error) throw error;
}

export async function deleteHeroSlide(id: string): Promise<void> {
  if (!supabase) {
    const rows = readLocalJsonArray<HeroSlide>(LOCAL_HERO_SLIDES_KEY);
    writeLocalJsonArray(LOCAL_HERO_SLIDES_KEY, rows.filter((row) => row.id !== id));
    return;
  }
  const { error } = await supabase.from('hero_slides').delete().eq('id', id);
  if (error) throw error;
}

export async function reorderHeroSlides(orderedIds: string[]): Promise<void> {
  if (!supabase) {
    const rows = readLocalJsonArray<HeroSlide>(LOCAL_HERO_SLIDES_KEY);
    const indexById = new Map(orderedIds.map((id, index) => [id, index]));
    const next = rows.map((row) => indexById.has(row.id) ? { ...row, sortOrder: indexById.get(row.id) as number } : row);
    writeLocalJsonArray(LOCAL_HERO_SLIDES_KEY, next);
    return;
  }
  await Promise.all(orderedIds.map((id, index) => supabase.from('hero_slides').update({ sort_order: index }).eq('id', id)));
}

// ---- Homepage Section Settings ----

export async function getHomepageSectionSettings(): Promise<HomepageSectionSetting[]> {
  if (!supabase) {
    const rows = readLocalJsonArray<HomepageSectionSetting>(LOCAL_HOMEPAGE_SECTIONS_KEY);
    if (rows.length === 0) {
      writeLocalJsonArray(LOCAL_HOMEPAGE_SECTIONS_KEY, DEFAULT_HOMEPAGE_SECTIONS);
      return sortBySortOrder(DEFAULT_HOMEPAGE_SECTIONS);
    }
    return sortBySortOrder(rows);
  }
  const { data, error } = await supabase.from('homepage_section_settings').select('*').order('sort_order', { ascending: true });
  if (error) throw error;
  return (data || []).map(rowToHomepageSectionSetting);
}

export async function getVisibleHomepageSectionSettings(): Promise<HomepageSectionSetting[]> {
  const all = await getHomepageSectionSettings();
  return all.filter((s) => s.isVisible);
}

export async function updateHomepageSectionSetting(id: string, patch: Partial<Pick<HomepageSectionSetting, 'title' | 'subtitle' | 'isVisible' | 'sortOrder' | 'tagId' | 'settings'>>): Promise<void> {
  if (patch.title !== undefined && !String(patch.title || '').trim()) {
    throw new Error('Section title is required.');
  }

  if (!supabase) {
    const rows = readLocalJsonArray<HomepageSectionSetting>(LOCAL_HOMEPAGE_SECTIONS_KEY);
    const source = rows.length > 0 ? rows : DEFAULT_HOMEPAGE_SECTIONS;
    const next = source.map((row) => row.id === id ? {
      ...row,
      ...(patch.title !== undefined ? { title: String(patch.title).trim() } : {}),
      ...(patch.subtitle !== undefined ? { subtitle: patch.subtitle } : {}),
      ...(patch.isVisible !== undefined ? { isVisible: patch.isVisible } : {}),
      ...(patch.sortOrder !== undefined ? { sortOrder: patch.sortOrder } : {}),
      ...(patch.tagId !== undefined ? { tagId: patch.tagId } : {}),
      ...(patch.settings !== undefined ? { settings: patch.settings } : {}),
      updatedAt: new Date().toISOString(),
    } : row);
    writeLocalJsonArray(LOCAL_HOMEPAGE_SECTIONS_KEY, next);
    return;
  }

  const payload: Record<string, unknown> = {};
  if (patch.title !== undefined) payload.title = String(patch.title).trim();
  if (patch.subtitle !== undefined) payload.subtitle = patch.subtitle;
  if (patch.isVisible !== undefined) payload.is_visible = patch.isVisible;
  if (patch.sortOrder !== undefined) payload.sort_order = patch.sortOrder;
  if (patch.tagId !== undefined) payload.tag_id = patch.tagId;
  if (patch.settings !== undefined) payload.settings = patch.settings || {};

  const { error } = await supabase.from('homepage_section_settings').update(payload).eq('id', id);
  if (error) throw error;
}

export async function createHomepageSection(input: { title: string; subtitle?: string | null; tagId: string }): Promise<HomepageSectionSetting> {
  const title = String(input.title || '').trim();
  if (!title) throw new Error('Section title is required.');
  if (!String(input.tagId || '').trim()) throw new Error('Select a tag for this section.');

  const sectionKey = `tag-${slugifyTagName(title)}-${Date.now().toString(36)}`;

  if (!supabase) {
    const rows = readLocalJsonArray<HomepageSectionSetting>(LOCAL_HOMEPAGE_SECTIONS_KEY);
    const source = rows.length > 0 ? rows : DEFAULT_HOMEPAGE_SECTIONS;
    const nextSortOrder = source.length > 0 ? Math.max(...source.map((r) => r.sortOrder)) + 1 : 0;
    const created: HomepageSectionSetting = {
      id: generateLocalId('section'),
      sectionKey,
      title,
      subtitle: input.subtitle?.trim() || null,
      isVisible: true,
      sortOrder: nextSortOrder,
      tagId: input.tagId,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    writeLocalJsonArray(LOCAL_HOMEPAGE_SECTIONS_KEY, [...source, created]);
    return created;
  }

  const { data: existing } = await supabase.from('homepage_section_settings').select('sort_order').order('sort_order', { ascending: false }).limit(1);
  const nextSortOrder = existing && existing.length > 0 ? Math.max(0, Number((existing[0] as any).sort_order || 0)) + 1 : 0;

  const { data, error } = await supabase
    .from('homepage_section_settings')
    .insert({
      section_key: sectionKey,
      title,
      subtitle: input.subtitle?.trim() || null,
      is_visible: true,
      sort_order: nextSortOrder,
      tag_id: input.tagId,
    })
    .select('*')
    .single();
  if (error) throw error;
  return rowToHomepageSectionSetting(data);
}

/** Add a first-page section of any kind (floating shoes, clothes rail, product row, ...). */
export async function createHomepageSectionOfKind(input: { kind: string; title: string; subtitle?: string | null; tagId?: string | null; settings?: Record<string, any> }): Promise<HomepageSectionSetting> {
  const title = String(input.title || '').trim();
  if (!title) throw new Error('Section title is required.');
  const kind = String(input.kind || '').trim().replace(/[^a-z0-9_]/gi, '') || 'landing_products';
  const sectionKey = `${kind}-${Date.now().toString(36)}`;
  const base = { title, subtitle: input.subtitle?.trim() || null, tagId: input.tagId || null, settings: input.settings || {} };
  if (!supabase) {
    const rows = readLocalJsonArray<HomepageSectionSetting>(LOCAL_HOMEPAGE_SECTIONS_KEY);
    const source = rows.length > 0 ? rows : DEFAULT_HOMEPAGE_SECTIONS;
    const created: HomepageSectionSetting = {
      id: generateLocalId('section'), sectionKey, ...base, isVisible: true,
      sortOrder: source.length > 0 ? Math.max(...source.map((r) => r.sortOrder)) + 1 : 0,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    };
    writeLocalJsonArray(LOCAL_HOMEPAGE_SECTIONS_KEY, [...source, created]);
    return created;
  }
  const { data: existing } = await supabase.from('homepage_section_settings').select('sort_order').order('sort_order', { ascending: false }).limit(1);
  const nextSortOrder = existing && existing.length > 0 ? Math.max(0, Number((existing[0] as any).sort_order || 0)) + 1 : 0;
  const { data, error } = await supabase
    .from('homepage_section_settings')
    .insert({ section_key: sectionKey, title: base.title, subtitle: base.subtitle, is_visible: true, sort_order: nextSortOrder, tag_id: base.tagId, settings: base.settings })
    .select('*')
    .single();
  if (error) throw error;
  return rowToHomepageSectionSetting(data);
}

export async function deleteHomepageSection(id: string): Promise<void> {
  if (!supabase) {
    const rows = readLocalJsonArray<HomepageSectionSetting>(LOCAL_HOMEPAGE_SECTIONS_KEY);
    const source = rows.length > 0 ? rows : DEFAULT_HOMEPAGE_SECTIONS;
    writeLocalJsonArray(LOCAL_HOMEPAGE_SECTIONS_KEY, source.filter((row) => row.id !== id));
    return;
  }
  const { error } = await supabase.from('homepage_section_settings').delete().eq('id', id);
  if (error) throw error;
}

export async function reorderHomepageSections(orderedIds: string[]): Promise<void> {
  if (!supabase) {
    const rows = readLocalJsonArray<HomepageSectionSetting>(LOCAL_HOMEPAGE_SECTIONS_KEY);
    const source = rows.length > 0 ? rows : DEFAULT_HOMEPAGE_SECTIONS;
    const indexById = new Map(orderedIds.map((id, index) => [id, index]));
    const next = source.map((row) => indexById.has(row.id) ? { ...row, sortOrder: indexById.get(row.id) as number } : row);
    writeLocalJsonArray(LOCAL_HOMEPAGE_SECTIONS_KEY, next);
    return;
  }
  await Promise.all(orderedIds.map((id, index) => supabase.from('homepage_section_settings').update({ sort_order: index }).eq('id', id)));
}

// ==================== TAGS ====================

const LOCAL_TAGS_KEY = 'flex_tags';

export async function getTags(): Promise<Tag[]> {
  if (!supabase) {
    return readLocalJsonArray<Tag>(LOCAL_TAGS_KEY).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  }
  const { data, error } = await supabase.from('tags').select('*').order('name', { ascending: true });
  if (error) throw error;
  return (data || []).map(rowToTag);
}

/** Finds each tag by name (any case), creating the ones that don't exist yet. Returns lower-case name -> tag id. */
export async function ensureTagsByName(names: string[]): Promise<Map<string, string>> {
  const wanted = Array.from(new Map(names.map((n) => String(n || '').trim()).filter(Boolean).map((n) => [n.toLowerCase(), n])).values());
  const byKey = new Map<string, string>();
  const index = (rows: Tag[]) => {
    for (const t of rows) {
      byKey.set(t.name.trim().toLowerCase(), t.id);
      if (t.slug) byKey.set(`slug:${t.slug}`, t.id);
    }
  };
  index(await getTags());
  const find = (n: string) => byKey.get(n.toLowerCase()) || byKey.get(`slug:${slugifyTagName(n)}`);
  for (const name of wanted) {
    if (find(name)) continue;
    try {
      const created = await createTag(name);
      index([created]);
    } catch {
      // Someone else made it, or a tag with the same web name exists: read the list again.
      index(await getTags());
    }
  }
  const out = new Map<string, string>();
  for (const name of wanted) {
    const id = find(name);
    if (id) out.set(name.toLowerCase(), id);
  }
  return out;
}

export async function createTag(name: string): Promise<Tag> {
  const trimmed = String(name || '').trim();
  if (!trimmed) throw new Error('Tag name is required.');
  const slug = slugifyTagName(trimmed);

  if (!supabase) {
    const rows = readLocalJsonArray<Tag>(LOCAL_TAGS_KEY);
    if (rows.some((row) => row.name.toLowerCase() === trimmed.toLowerCase())) {
      throw new Error(`A tag named "${trimmed}" already exists.`);
    }
    const created: Tag = { id: generateLocalId('tag'), name: trimmed, slug, createdAt: new Date().toISOString() };
    writeLocalJsonArray(LOCAL_TAGS_KEY, [...rows, created]);
    return created;
  }

  const { data: existing } = await supabase.from('tags').select('id').ilike('name', trimmed).maybeSingle();
  if (existing) throw new Error(`A tag named "${trimmed}" already exists.`);

  const { data, error } = await supabase.from('tags').insert({ name: trimmed, slug }).select('*').single();
  if (error) {
    if (error.code === '23505') throw new Error(`A tag named "${trimmed}" already exists.`);
    throw error;
  }
  return rowToTag(data);
}

export async function updateTag(id: string, name: string): Promise<void> {
  const trimmed = String(name || '').trim();
  if (!trimmed) throw new Error('Tag name is required.');
  const slug = slugifyTagName(trimmed);

  if (!supabase) {
    const rows = readLocalJsonArray<Tag>(LOCAL_TAGS_KEY);
    if (rows.some((row) => row.id !== id && row.name.toLowerCase() === trimmed.toLowerCase())) {
      throw new Error(`A tag named "${trimmed}" already exists.`);
    }
    writeLocalJsonArray(LOCAL_TAGS_KEY, rows.map((row) => row.id === id ? { ...row, name: trimmed, slug } : row));
    return;
  }

  const { data: existing } = await supabase.from('tags').select('id').ilike('name', trimmed).neq('id', id).maybeSingle();
  if (existing) throw new Error(`A tag named "${trimmed}" already exists.`);

  const { error } = await supabase.from('tags').update({ name: trimmed, slug }).eq('id', id);
  if (error) {
    if (error.code === '23505') throw new Error(`A tag named "${trimmed}" already exists.`);
    throw error;
  }
}

export async function deleteTag(id: string): Promise<void> {
  if (!supabase) {
    const rows = readLocalJsonArray<Tag>(LOCAL_TAGS_KEY);
    writeLocalJsonArray(LOCAL_TAGS_KEY, rows.filter((row) => row.id !== id));
    // Also detach this tag from any locally-stored products and tag-linked sections.
    const saved = localStorage.getItem('flex_products');
    if (saved) {
      const products: Product[] = JSON.parse(saved);
      localStorage.setItem('flex_products', JSON.stringify(products.map((p) => ({ ...p, tagIds: (p.tagIds || []).filter((t) => t !== id) }))));
    }
    const sections = readLocalJsonArray<HomepageSectionSetting>(LOCAL_HOMEPAGE_SECTIONS_KEY);
    if (sections.length > 0) {
      writeLocalJsonArray(LOCAL_HOMEPAGE_SECTIONS_KEY, sections.map((s) => s.tagId === id ? { ...s, tagId: null } : s));
    }
    return;
  }
  // product_tags rows cascade-delete; homepage_section_settings.tag_id is ON DELETE SET NULL.
  const { error } = await supabase.from('tags').delete().eq('id', id);
  if (error) throw error;
}

async function attachProductTags(products: Product[]): Promise<void> {
  if (!supabase || products.length === 0) return;
  try {
    // Read in pages: the API returns at most 1000 rows per request, and products carry many tags.
    const data: any[] = [];
    for (let from = 0; ; from += 1000) {
      const { data: page, error } = await supabase.from('product_tags').select('product_id, tag_id').order('product_id').order('tag_id').range(from, from + 999);
      if (error) throw error;
      data.push(...(page || []));
      if (!page || page.length < 1000) break;
    }

    const tagIdsByProduct = new Map<string, string[]>();
    for (const row of data || []) {
      const productId = String((row as any).product_id || '').trim();
      const tagId = String((row as any).tag_id || '').trim();
      if (!productId || !tagId) continue;
      const existing = tagIdsByProduct.get(productId) || [];
      existing.push(tagId);
      tagIdsByProduct.set(productId, existing);
    }

    for (const product of products) {
      product.tagIds = tagIdsByProduct.get(String(product.Product_ID || '').trim()) || [];
    }
  } catch (error) {
    console.warn('Unable to attach product tags (continuing without them):', error);
  }
}

async function syncProductTags(productId: string, tagIds: string[] | undefined): Promise<void> {
  if (!supabase) return;
  // undefined means "tags not given" (for example an import file without a tags column): keep what is stored.
  if (tagIds === undefined) return;
  const normalized = Array.from(new Set((tagIds || []).map((id) => String(id || '').trim()).filter(Boolean)));

  const { error: deleteError } = await supabase.from('product_tags').delete().eq('product_id', productId);
  if (deleteError) throw deleteError;

  if (normalized.length === 0) return;

  const { error: insertError } = await supabase
    .from('product_tags')
    .insert(normalized.map((tagId) => ({ product_id: productId, tag_id: tagId })));
  if (insertError) throw insertError;
}
