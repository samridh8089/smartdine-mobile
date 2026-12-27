/**
 * Mobile ESC/POS Thermal Receipt & KOT Formatter (58mm / 80mm).
 * Mirrors src/lib/escposFormatter.ts with pure JS/Buffer-free encoding for React Native.
 */

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

const CMD_INIT = [ESC, 0x40];
const CMD_ALIGN_LEFT = [ESC, 0x61, 0x00];
const CMD_ALIGN_CENTER = [ESC, 0x61, 0x01];
const CMD_BOLD_ON = [ESC, 0x45, 0x01];
const CMD_BOLD_OFF = [ESC, 0x45, 0x00];
const CMD_DOUBLE_ON = [GS, 0x21, 0x11];
const CMD_DOUBLE_OFF = [GS, 0x21, 0x00];
const CMD_CUT_PARTIAL = [GS, 0x56, 0x42, 0x00];

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function bytesToBase64(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] || 0;
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const trip = (b0 << 16) | (b1 << 8) | b2;
    out += B64_CHARS[(trip >> 18) & 63];
    out += B64_CHARS[(trip >> 12) & 63];
    out += i + 1 < bytes.length ? B64_CHARS[(trip >> 6) & 63] : '=';
    out += i + 2 < bytes.length ? B64_CHARS[trip & 63] : '=';
  }
  return out;
}

function sanitizeAscii(text) {
  return String(text || '')
    .replace(/₹/g, 'Rs.')
    .replace(/[•·]/g, '-')
    .replace(/[^\x20-\x7e\n]/g, ' ')
    .replace(/\r/g, '');
}

function encodeAscii(text) {
  const clean = sanitizeAscii(text);
  const arr = [];
  for (let i = 0; i < clean.length; i++) {
    arr.push(clean.charCodeAt(i) & 0x7f);
  }
  return arr;
}

function padTwoCol(left, right, cols) {
  const l = sanitizeAscii(left).trim();
  const r = sanitizeAscii(right).trim();
  if (l.length + r.length + 1 <= cols) {
    return `${l}${' '.repeat(cols - l.length - r.length)}${r}`;
  }
  const maxLeft = Math.max(8, cols - r.length - 1);
  const trimmed = l.length > maxLeft ? `${l.slice(0, maxLeft - 1)}.` : l;
  return `${trimmed}${' '.repeat(Math.max(1, cols - trimmed.length - r.length))}${r}`;
}

export function buildMobileKotEscPos(input) {
  const cols = input?.paperWidth === '58mm' ? 32 : 48;
  const divider = '-'.repeat(cols);
  const buf = [];
  const push = (t = '') => buf.push(...encodeAscii(t), LF);

  buf.push(...CMD_INIT, ...CMD_ALIGN_CENTER, ...CMD_BOLD_ON, ...CMD_DOUBLE_ON);
  push('KITCHEN KOT');
  buf.push(...CMD_DOUBLE_OFF);
  push(input?.restaurantName || 'Kitchen');
  buf.push(...CMD_BOLD_OFF);
  push(divider);

  buf.push(...CMD_ALIGN_LEFT, ...CMD_BOLD_ON);
  push(`Order: ${input?.formattedOrderId || 'ORD'}${input?.kotNumber ? ` | KOT: ${input.kotNumber}` : ''}`);
  push(`${input?.orderTypeLabel || 'Dine-In'} | ${input?.tableLabel || 'Table'}`);
  if (input?.batchNumber > 1) push(`ROUND #${input.batchNumber}`);
  buf.push(...CMD_BOLD_OFF);
  push(`Time: ${input?.timestamp || new Date().toLocaleTimeString()}`);
  push(divider);

  buf.push(...CMD_BOLD_ON);
  for (const it of input?.items || []) {
    push(`${Number(it.quantity || 1)}x ${it.name}${it.variantName ? ` (${it.variantName})` : ''}`);
    if (it.notes) {
      buf.push(...CMD_BOLD_OFF);
      push(`  Note: ${it.notes}`);
      buf.push(...CMD_BOLD_ON);
    }
  }
  buf.push(...CMD_BOLD_OFF);
  if (input?.cookingNotes) {
    push(divider);
    push(`NOTES: ${input.cookingNotes}`);
  }
  push(divider);
  push('');
  push('');
  buf.push(...CMD_CUT_PARTIAL);

  return {
    base64: bytesToBase64(buf),
    plainText: [
      `KITCHEN KOT - ${sanitizeAscii(input?.restaurantName || 'Kitchen')}`,
      divider,
      `Order: ${sanitizeAscii(input?.formattedOrderId || 'ORD')}`,
      `${sanitizeAscii(input?.orderTypeLabel || 'Dine-In')} | ${sanitizeAscii(input?.tableLabel || 'Table')}`,
      divider,
      ...(input?.items || []).map((it) => `${Number(it.quantity || 1)}x ${sanitizeAscii(it.name)}${it.notes ? ` (${sanitizeAscii(it.notes)})` : ''}`),
      ...(input?.cookingNotes ? [divider, `NOTES: ${sanitizeAscii(input.cookingNotes)}`] : []),
      divider,
    ].join('\n'),
  };
}

export function buildMobileReceiptEscPos(input) {
  const cols = input?.paperWidth === '58mm' ? 32 : 48;
  const divider = '-'.repeat(cols);
  const buf = [];
  const push = (t = '') => buf.push(...encodeAscii(t), LF);
  const money = (v) => `Rs.${Number(v || 0).toFixed(2)}`;

  buf.push(...CMD_INIT, ...CMD_ALIGN_CENTER, ...CMD_BOLD_ON, ...CMD_DOUBLE_ON);
  push(input?.restaurantName || 'CleverOps POS');
  buf.push(...CMD_DOUBLE_OFF, ...CMD_BOLD_OFF);
  if (input?.gstNumber) push(`GSTIN: ${input.gstNumber}`);
  push(divider);

  buf.push(...CMD_ALIGN_LEFT);
  if (input?.billNumber) push(`Invoice: ${input.billNumber}`);
  push(`Order: ${input?.formattedOrderId || 'ORD'}`);
  push(`Table/Mode: ${input?.tableLabel || 'DINE-IN'}`);
  push(`Date: ${input?.timestamp || new Date().toLocaleString()}`);
  push(divider);

  for (const it of input?.items || []) {
    const qty = Number(it.quantity || 1);
    push(padTwoCol(`${qty}x ${it.name}`, money(Number(it.price || 0) * qty), cols));
  }
  push(divider);
  push(padTwoCol('Subtotal', money(input?.subtotal || 0), cols));
  if (Number(input?.discountAmount || 0) > 0) {
    push(padTwoCol('Discount', `-${money(input.discountAmount)}`, cols));
  }
  if (Number(input?.gstAmount || 0) > 0) {
    push(padTwoCol('GST', money(input.gstAmount), cols));
  }
  if (Number(input?.serviceChargeAmount || 0) > 0) {
    push(padTwoCol('Service Charge', money(input.serviceChargeAmount), cols));
  }
  push(divider);
  buf.push(...CMD_BOLD_ON);
  push(padTwoCol('TOTAL', money(input?.grandTotal || 0), cols));
  buf.push(...CMD_BOLD_OFF);
  push(`Payment: ${input?.paymentSummary || 'PENDING'}`);
  push(divider);
  buf.push(...CMD_ALIGN_CENTER);
  push(input?.footerNote || 'Thank you! Visit again.');
  push('');
  push('');
  buf.push(...CMD_CUT_PARTIAL);

  return {
    base64: bytesToBase64(buf),
    plainText: [
      sanitizeAscii(input?.restaurantName || 'CleverOps POS'),
      divider,
      `Order: ${sanitizeAscii(input?.formattedOrderId || 'ORD')} | ${sanitizeAscii(input?.tableLabel || 'DINE-IN')}`,
      divider,
      ...(input?.items || []).map((it) => padTwoCol(`${Number(it.quantity || 1)}x ${it.name}`, money(Number(it.price || 0) * Number(it.quantity || 1)), cols)),
      divider,
      padTwoCol('TOTAL', money(input?.grandTotal || 0), cols),
      `Payment: ${sanitizeAscii(input?.paymentSummary || 'PENDING')}`,
      divider,
    ].join('\n'),
  };
}
