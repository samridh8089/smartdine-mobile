/**
 * Bazaar List PDF & Image (PNG) Exporter (Native Mobile APK)
 *
 * Pure JS zero-dependency multi-page %PDF-1.4 writer and uncompressed-DEFLATE PNG writer.
 * Saves via expo-file-system and invokes Android/iOS native Share sheet.
 */

import { formatCurrency, formatStock } from './recipeStockPlanner.js';

function sanitizeAscii(input) {
  if (input === null || input === undefined) return '';
  return String(input)
    .replace(/₹/g, 'Rs.')
    .replace(/[–—]/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/•/g, '|')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapePdfLiteral(str) {
  return str.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function wrapTextByChars(text, maxChars) {
  const clean = (text || '').trim();
  if (!clean) return [''];
  if (clean.length <= maxChars) return [clean];
  const words = clean.split(/\s+/);
  const lines = [];
  let current = '';
  for (const word of words) {
    if (!current) {
      if (word.length <= maxChars) current = word;
      else {
        for (let i = 0; i < word.length; i += maxChars) lines.push(word.slice(i, i + maxChars));
      }
      continue;
    }
    if (current.length + 1 + word.length <= maxChars) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      if (word.length <= maxChars) current = word;
      else {
        current = '';
        for (let i = 0; i < word.length; i += maxChars) {
          const chunk = word.slice(i, i + maxChars);
          if (i + maxChars >= word.length) current = chunk;
          else lines.push(chunk);
        }
      }
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [''];
}

function utf8Bytes(str) {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str);
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) out[i] = str.charCodeAt(i) & 0x7f;
  return out;
}

export function buildBazaarExportFilename(title, ext) {
  const clean = (title || 'Bazaar_List')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 36);
  const datePart = new Date().toISOString().slice(0, 10);
  return `Bazaar_List_${clean || 'Plan'}_${datePart}.${ext}`;
}

function formatExportDate(iso) {
  try {
    const dt = iso ? new Date(iso) : new Date();
    return dt.toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return new Date().toISOString().slice(0, 16);
  }
}

export function generateBazaarListPdfBytes(data) {
  const a4W = 595.28;
  const a4H = 841.89;
  const marginX = 32;
  const contentW = a4W - marginX * 2;
  const activeRows = (data?.rows || []).filter(r => r.included && Number(r.buyQty) > 0);
  const grandTotal = activeRows.reduce((sum, r) => sum + Number(r.lineTotal || 0), 0);

  const pageStreams = [];
  let s = '';
  let y = a4H - 36;

  const drawTableHeader = () => {
    s += `0.06 0.09 0.16 rg ${marginX} ${y - 18} ${contentW} 20 re f\n`;
    s += `BT /F2 8 Tf 1 1 1 rg ${marginX + 6} ${y - 11} Td (#) Tj ET\n`;
    s += `BT /F2 8 Tf 1 1 1 rg ${marginX + 26} ${y - 11} Td (ITEM NAME) Tj ET\n`;
    s += `BT /F2 8 Tf 1 1 1 rg ${marginX + 195} ${y - 11} Td (BUY QTY) Tj ET\n`;
    s += `BT /F2 8 Tf 1 1 1 rg ${marginX + 272} ${y - 11} Td (RATE) Tj ET\n`;
    s += `BT /F2 8 Tf 1 1 1 rg ${marginX + 356} ${y - 11} Td (AMOUNT) Tj ET\n`;
    s += `BT /F2 8 Tf 1 1 1 rg ${marginX + 425} ${y - 11} Td (FOR DISHES) Tj ET\n`;
    y -= 22;
  };

  const startNewPage = () => {
    if (s) pageStreams.push(s);
    s = '';
    y = a4H - 36;
    const miniTitle = sanitizeAscii(data?.title || 'Bazaar Purchase List').slice(0, 70);
    s += `BT /F2 10 Tf 0.06 0.09 0.16 rg ${marginX} ${y} Td (${escapePdfLiteral(miniTitle)} - Continued) Tj ET\n`;
    y -= 16;
    drawTableHeader();
  };

  const restTitle = sanitizeAscii(data?.restaurantName || 'CLEVEROPS KITCHEN').toUpperCase();
  const statusLabel =
    data?.status === 'completed' ? 'STOCKED IN' : data?.status === 'pending' ? 'PENDING TALLY' : 'BAZAAR LIST';
  s += `0.06 0.09 0.16 RG 2 w ${marginX} ${y + 8} m ${a4W - marginX} ${y + 8} l S\n`;
  s += `BT /F2 14 Tf 0.06 0.09 0.16 rg ${marginX} ${y - 8} Td (${escapePdfLiteral(restTitle)}) Tj ET\n`;
  s += `0.02 0.59 0.41 rg ${a4W - marginX - 108} ${y - 14} 108 20 re f\n`;
  s += `BT /F2 8.5 Tf 1 1 1 rg ${a4W - marginX - 96} ${y - 7} Td (${escapePdfLiteral(statusLabel)}) Tj ET\n`;
  y -= 26;

  const titleLines = wrapTextByChars(sanitizeAscii(data?.title || 'Bazaar Purchase List'), 88);
  for (const line of titleLines) {
    s += `BT /F2 10.5 Tf 0.06 0.09 0.16 rg ${marginX} ${y} Td (${escapePdfLiteral(line)}) Tj ET\n`;
    y -= 13;
  }

  const metaLine = sanitizeAscii(
    `Supplier: ${data?.supplierName || 'Local Market'} | Mode: ${
      data?.qtyMode === 'shortfall' ? 'Shortfall Only' : 'Exact Recipe Qty'
    } | Date: ${formatExportDate(data?.createdAt)}`
  );
  s += `BT /F1 8.5 Tf 0.35 0.4 0.5 rg ${marginX} ${y} Td (${escapePdfLiteral(metaLine)}) Tj ET\n`;
  y -= 14;

  const dishesText =
    data?.selectedBatchLabels && data.selectedBatchLabels.length > 0
      ? sanitizeAscii(`Dishes: ${data.selectedBatchLabels.join(', ')}`)
      : '';
  if (dishesText) {
    const dishLines = wrapTextByChars(dishesText, 96);
    const boxH = dishLines.length * 11 + 10;
    s += `0.97 0.98 0.99 rg 0.85 0.88 0.92 RG 0.8 w ${marginX} ${y - boxH + 6} ${contentW} ${boxH} re B\n`;
    let dy = y - 6;
    for (const dl of dishLines) {
      s += `BT /F1 8 Tf 0.15 0.2 0.3 rg ${marginX + 8} ${dy} Td (${escapePdfLiteral(dl)}) Tj ET\n`;
      dy -= 11;
    }
    y -= boxH + 8;
  }

  drawTableHeader();

  activeRows.forEach((row, idx) => {
    const itemLines = wrapTextByChars(sanitizeAscii(row.itemName), 28);
    const dishSummary =
      row.recipeBreakdown && row.recipeBreakdown.length > 0
        ? row.recipeBreakdown.map(b => `${b.dishLabel} (${formatStock(b.qtyInBuyUnit)})`).join(', ')
        : 'Extra market item';
    const breakdownLines = wrapTextByChars(sanitizeAscii(dishSummary), 22);
    const maxLines = Math.max(itemLines.length, breakdownLines.length, 1);
    const rowH = maxLines * 11 + 8;

    if (y - rowH < 70) startNewPage();

    if (idx % 2 === 1) {
      s += `0.97 0.98 0.99 rg ${marginX} ${y - rowH + 4} ${contentW} ${rowH} re f\n`;
    }
    s += `0.9 0.92 0.95 RG 0.5 w ${marginX} ${y - rowH + 4} m ${a4W - marginX} ${y - rowH + 4} l S\n`;

    const textY = y - 8;
    s += `BT /F1 8.5 Tf 0.3 0.35 0.45 rg ${marginX + 6} ${textY} Td (${idx + 1}) Tj ET\n`;
    itemLines.forEach((il, li) => {
      s += `BT /F2 8.5 Tf 0.06 0.09 0.16 rg ${marginX + 26} ${textY - li * 11} Td (${escapePdfLiteral(il)}) Tj ET\n`;
    });

    const qtyText = sanitizeAscii(`${formatStock(row.buyQty)} ${row.buyUnit}`);
    const rateText =
      Number(row.approxRate || 0) > 0
        ? sanitizeAscii(`Rs.${formatCurrency(row.approxRate)}/${row.rateUnit}`)
        : '-';
    const amtText = sanitizeAscii(`Rs.${formatCurrency(row.lineTotal)}`);

    s += `BT /F2 8.5 Tf 0.06 0.09 0.16 rg ${marginX + 195} ${textY} Td (${escapePdfLiteral(qtyText)}) Tj ET\n`;
    s += `BT /F1 8.5 Tf 0.25 0.3 0.4 rg ${marginX + 272} ${textY} Td (${escapePdfLiteral(rateText)}) Tj ET\n`;
    s += `BT /F2 8.5 Tf 0.02 0.45 0.3 rg ${marginX + 356} ${textY} Td (${escapePdfLiteral(amtText)}) Tj ET\n`;

    breakdownLines.forEach((bl, bi) => {
      s += `BT /F1 7.5 Tf 0.35 0.4 0.5 rg ${marginX + 425} ${textY - bi * 11} Td (${escapePdfLiteral(bl)}) Tj ET\n`;
    });

    y -= rowH;
  });

  if (y < 90) startNewPage();
  y -= 8;
  s += `0.06 0.09 0.16 rg ${marginX} ${y - 26} ${contentW} 28 re f\n`;
  s += `BT /F2 9.5 Tf 1 1 1 rg ${marginX + 10} ${y - 16} Td (${escapePdfLiteral(
    `TOTAL ITEMS: ${activeRows.length}`
  )}) Tj ET\n`;
  const totalLabel =
    data?.status === 'completed'
      ? `FINAL BILL: Rs.${formatCurrency(data.actualTotal ?? grandTotal)}`
      : `EST. / BILL TOTAL: Rs.${formatCurrency(grandTotal)}`;
  s += `BT /F2 10.5 Tf 0.43 0.93 0.72 rg ${a4W - marginX - 185} ${y - 16} Td (${escapePdfLiteral(
    sanitizeAscii(totalLabel)
  )}) Tj ET\n`;

  if (s) pageStreams.push(s);

  const totalPages = pageStreams.length;
  for (let p = 0; p < totalPages; p++) {
    pageStreams[p] += `BT /F1 7.5 Tf 0.5 0.55 0.65 rg ${marginX} 22 Td (${escapePdfLiteral(
      `CleverOps Bazaar List | Page ${p + 1} of ${totalPages}`
    )}) Tj ET\n`;
  }

  const objects = [];
  const offsets = [];
  const header = '%PDF-1.4\n';
  let currentOffset = utf8Bytes(header).length;

  function pushObj(str) {
    offsets.push(currentOffset);
    const b = utf8Bytes(str);
    objects.push(b);
    currentOffset += b.length;
  }

  const pageObjNums = [];
  for (let i = 0; i < totalPages; i++) pageObjNums.push(5 + i * 2);

  pushObj('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  pushObj(`2 0 obj\n<< /Type /Pages /Kids [${pageObjNums.map(n => `${n} 0 R`).join(' ')}] /Count ${totalPages} >>\nendobj\n`);
  pushObj('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n');
  pushObj('4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n');

  for (let i = 0; i < totalPages; i++) {
    const pageObjId = 5 + i * 2;
    const contentObjId = pageObjId + 1;
    const streamStr = pageStreams[i];
    pushObj(
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${a4W} ${a4H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`
    );
    pushObj(`${contentObjId} 0 obj\n<< /Length ${utf8Bytes(streamStr).length} >>\nstream\n${streamStr}endstream\nendobj\n`);
  }

  const totalObjCount = 1 + objects.length;
  const startXref = currentOffset;
  let xref = `xref\n0 ${totalObjCount}\n0000000000 65535 f \n`;
  offsets.forEach(off => {
    xref += String(off).padStart(10, '0') + ' 00000 n \n';
  });
  xref += `trailer\n<< /Size ${totalObjCount} /Root 1 0 R >>\nstartxref\n${startXref}\n%%EOF`;

  const xrefBytes = utf8Bytes(xref);
  const finalPdf = new Uint8Array(currentOffset + xrefBytes.length);
  finalPdf.set(utf8Bytes(header), 0);
  let pos = utf8Bytes(header).length;
  for (const obj of objects) {
    finalPdf.set(obj, pos);
    pos += obj.length;
  }
  finalPdf.set(xrefBytes, pos);
  return finalPdf;
}

// Compact 5x7 upper-case + symbol bitmap font (column-major or 7 rows of 5 bits) for pure-JS PNG rendering
const FONT_5X7 = {
  ' ': [0, 0, 0, 0, 0, 0, 0],
  A: [14, 17, 17, 31, 17, 17, 17],
  B: [30, 17, 17, 30, 17, 17, 30],
  C: [14, 17, 16, 16, 16, 17, 14],
  D: [30, 17, 17, 17, 17, 17, 30],
  E: [31, 16, 16, 30, 16, 16, 31],
  F: [31, 16, 16, 30, 16, 16, 16],
  G: [14, 17, 16, 23, 17, 17, 14],
  H: [17, 17, 17, 31, 17, 17, 17],
  I: [14, 4, 4, 4, 4, 4, 14],
  J: [7, 2, 2, 2, 2, 18, 12],
  K: [17, 18, 20, 24, 20, 18, 17],
  L: [16, 16, 16, 16, 16, 16, 31],
  M: [17, 27, 21, 21, 17, 17, 17],
  N: [17, 25, 21, 19, 17, 17, 17],
  O: [14, 17, 17, 17, 17, 17, 14],
  P: [30, 17, 17, 30, 16, 16, 16],
  Q: [14, 17, 17, 17, 21, 18, 13],
  R: [30, 17, 17, 30, 20, 18, 17],
  S: [15, 16, 16, 14, 1, 1, 30],
  T: [31, 4, 4, 4, 4, 4, 4],
  U: [17, 17, 17, 17, 17, 17, 14],
  V: [17, 17, 17, 17, 17, 10, 4],
  W: [17, 17, 17, 21, 21, 27, 17],
  X: [17, 17, 10, 4, 10, 17, 17],
  Y: [17, 17, 10, 4, 4, 4, 4],
  Z: [31, 1, 2, 4, 8, 16, 31],
  '0': [14, 17, 19, 21, 25, 17, 14],
  '1': [4, 12, 4, 4, 4, 4, 14],
  '2': [14, 17, 1, 6, 8, 16, 31],
  '3': [30, 1, 1, 14, 1, 1, 30],
  '4': [2, 6, 10, 18, 31, 2, 2],
  '5': [31, 16, 30, 1, 1, 17, 14],
  '6': [6, 8, 16, 30, 17, 17, 14],
  '7': [31, 1, 2, 4, 8, 8, 8],
  '8': [14, 17, 17, 14, 17, 17, 14],
  '9': [14, 17, 17, 15, 1, 2, 12],
  '.': [0, 0, 0, 0, 0, 12, 12],
  ',': [0, 0, 0, 0, 0, 4, 8],
  ':': [0, 12, 12, 0, 12, 12, 0],
  '-': [0, 0, 0, 31, 0, 0, 0],
  '+': [0, 4, 4, 31, 4, 4, 0],
  '/': [1, 2, 2, 4, 8, 8, 16],
  '(': [2, 4, 8, 8, 8, 4, 2],
  ')': [8, 4, 2, 2, 2, 4, 8],
  '|': [4, 4, 4, 4, 4, 4, 4],
  '#': [10, 31, 10, 10, 31, 10, 0],
  '&': [12, 18, 20, 8, 21, 18, 13],
  '=': [0, 0, 31, 0, 31, 0, 0],
  '%': [25, 25, 2, 4, 8, 19, 19],
  "'": [4, 4, 8, 0, 0, 0, 0]
};

const CRC32_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(bytes) {
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.length; i++) {
    a = (a + bytes[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

function writeU32BE(buf, offset, val) {
  buf[offset] = (val >>> 24) & 0xff;
  buf[offset + 1] = (val >>> 16) & 0xff;
  buf[offset + 2] = (val >>> 8) & 0xff;
  buf[offset + 3] = val & 0xff;
}

function makePngChunk(typeStr, data) {
  const chunk = new Uint8Array(8 + data.length + 4);
  writeU32BE(chunk, 0, data.length);
  for (let i = 0; i < 4; i++) chunk[4 + i] = typeStr.charCodeAt(i);
  chunk.set(data, 8);
  const crcVal = crc32(chunk.subarray(4, 8 + data.length));
  writeU32BE(chunk, 8 + data.length, crcVal);
  return chunk;
}

/**
 * Zero-dependency pure-JS PNG raster generator for Native Mobile APK (stored zlib RGB image).
 */
export function generateBazaarListPngBytes(data) {
  const width = 900;
  const activeRows = (data?.rows || []).filter(r => r.included && Number(r.buyQty) > 0);
  const grandTotal = activeRows.reduce((sum, r) => sum + Number(r.lineTotal || 0), 0);

  const dishesFullText =
    data?.selectedBatchLabels && data.selectedBatchLabels.length > 0
      ? `DISHES: ${sanitizeAscii(data.selectedBatchLabels.join(', '))}`
      : '';
  const titleLines = wrapTextByChars(sanitizeAscii(data?.title || 'BAZAAR PURCHASE LIST'), 64);
  const dishLines = dishesFullText ? wrapTextByChars(dishesFullText, 68) : [];

  const rowLayouts = activeRows.map(row => {
    const nameLines = wrapTextByChars(sanitizeAscii(row.itemName), 28);
    const dishStr =
      row.recipeBreakdown && row.recipeBreakdown.length > 0
        ? row.recipeBreakdown.map(b => `${b.dishLabel} (${formatStock(b.qtyInBuyUnit)})`).join(', ')
        : 'Extra market item';
    const breakdownLines = wrapTextByChars(sanitizeAscii(dishStr), 54);
    const height = Math.max(44, nameLines.length * 18 + breakdownLines.length * 16 + 16);
    return { row, nameLines, breakdownLines, height };
  });

  const headerH = 90 + titleLines.length * 20 + (dishLines.length > 0 ? dishLines.length * 18 + 22 : 10);
  const totalHeight = Math.min(8000, headerH + 34 + rowLayouts.reduce((s, r) => s + r.height, 0) + 74);

  // Raw scanlines: 1 filter byte (0) + width * 3 RGB bytes per row
  const stride = 1 + width * 3;
  const raw = new Uint8Array(totalHeight * stride);
  raw.fill(255);
  for (let y = 0; y < totalHeight; y++) raw[y * stride] = 0;

  function fillRect(rx, ry, rw, rh, rgb) {
    const x0 = Math.max(0, Math.floor(rx));
    const y0 = Math.max(0, Math.floor(ry));
    const x1 = Math.min(width, Math.floor(rx + rw));
    const y1 = Math.min(totalHeight, Math.floor(ry + rh));
    for (let y = y0; y < y1; y++) {
      let base = y * stride + 1 + x0 * 3;
      for (let x = x0; x < x1; x++) {
        raw[base] = rgb[0];
        raw[base + 1] = rgb[1];
        raw[base + 2] = rgb[2];
        base += 3;
      }
    }
  }

  function drawText(text, tx, ty, scale, rgb) {
    const upper = sanitizeAscii(text).toUpperCase();
    let cx = Math.floor(tx);
    for (let i = 0; i < upper.length; i++) {
      const ch = upper[i];
      const glyph = FONT_5X7[ch] || FONT_5X7[' '];
      for (let rowIdx = 0; rowIdx < 7; rowIdx++) {
        const bits = glyph[rowIdx];
        for (let colIdx = 0; colIdx < 5; colIdx++) {
          if (bits & (1 << (4 - colIdx))) {
            fillRect(cx + colIdx * scale, ty + rowIdx * scale, scale, scale, rgb);
          }
        }
      }
      cx += 6 * scale;
      if (cx > width - 20) break;
    }
  }

  const darkSlate = [15, 23, 42];
  const emerald = [5, 150, 105];
  const white = [255, 255, 255];
  const slateText = [71, 85, 105];
  const borderGray = [226, 232, 240];
  const lightGray = [248, 250, 252];

  // Header
  fillRect(0, 0, width, 56, darkSlate);
  drawText(data?.restaurantName || 'CLEVEROPS KITCHEN', 28, 20, 2, white);
  fillRect(width - 210, 12, 182, 32, emerald);
  drawText(data?.status === 'completed' ? 'STOCKED IN' : 'BAZAAR LIST', width - 190, 21, 2, white);

  let curY = 72;
  for (const tl of titleLines) {
    drawText(tl, 28, curY, 2, darkSlate);
    curY += 20;
  }

  drawText(
    `SUPPLIER: ${data?.supplierName || 'LOCAL MARKET'} | DATE: ${formatExportDate(data?.createdAt)}`,
    28,
    curY,
    2,
    slateText
  );
  curY += 22;

  if (dishLines.length > 0) {
    const boxH = dishLines.length * 18 + 14;
    fillRect(28, curY, width - 56, boxH, lightGray);
    let dy = curY + 8;
    for (const dl of dishLines) {
      drawText(dl, 38, dy, 2, darkSlate);
      dy += 18;
    }
    curY += boxH + 10;
  }

  // Table header
  fillRect(28, curY, width - 56, 32, darkSlate);
  drawText('#  ITEM NAME', 38, curY + 9, 2, white);
  drawText('QTY', 450, curY + 9, 2, white);
  drawText('RATE', 600, curY + 9, 2, white);
  drawText('AMOUNT', 755, curY + 9, 2, white);
  curY += 32;

  rowLayouts.forEach(({ row, nameLines, breakdownLines, height }, idx) => {
    if (curY + height > totalHeight - 60) return;
    if (idx % 2 === 1) fillRect(28, curY, width - 56, height, lightGray);
    fillRect(28, curY + height - 1, width - 56, 1, borderGray);

    let ry = curY + 8;
    nameLines.forEach((nl, ni) => {
      drawText(ni === 0 ? `${idx + 1}. ${nl}` : `   ${nl}`, 38, ry, 2, darkSlate);
      ry += 18;
    });
    breakdownLines.forEach(bl => {
      drawText(bl, 54, ry, 2, slateText);
      ry += 16;
    });

    drawText(`${formatStock(row.buyQty)} ${row.buyUnit}`, 450, curY + 10, 2, darkSlate);
    const rateTxt = Number(row.approxRate || 0) > 0 ? `Rs.${formatCurrency(row.approxRate)}/${row.rateUnit}` : '-';
    drawText(rateTxt, 600, curY + 10, 2, slateText);
    drawText(`Rs.${formatCurrency(row.lineTotal)}`, 755, curY + 10, 2, emerald);
    curY += height;
  });

  // Footer
  curY += 12;
  fillRect(28, curY, width - 56, 44, darkSlate);
  drawText(`TOTAL ITEMS: ${activeRows.length}`, 44, curY + 15, 2, white);
  const totalTxt =
    data?.status === 'completed'
      ? `BILL: Rs.${formatCurrency(data.actualTotal ?? grandTotal)}`
      : `TOTAL: Rs.${formatCurrency(grandTotal)}`;
  drawText(totalTxt, 620, curY + 15, 2, [52, 211, 153]);

  // Wrap raw scanlines into stored DEFLATE zlib stream (max 65535 bytes per block)
  const blockCount = Math.ceil(raw.length / 65535);
  const zlibLen = 2 + raw.length + blockCount * 5 + 4;
  const zlib = new Uint8Array(zlibLen);
  let zPos = 0;
  zlib[zPos++] = 0x78;
  zlib[zPos++] = 0x01;

  for (let offset = 0; offset < raw.length; offset += 65535) {
    const chunkLen = Math.min(65535, raw.length - offset);
    const isFinal = offset + chunkLen >= raw.length ? 1 : 0;
    const nlen = (~chunkLen) & 0xffff;
    zlib[zPos++] = isFinal;
    zlib[zPos++] = chunkLen & 0xff;
    zlib[zPos++] = (chunkLen >>> 8) & 0xff;
    zlib[zPos++] = nlen & 0xff;
    zlib[zPos++] = (nlen >>> 8) & 0xff;
    zlib.set(raw.subarray(offset, offset + chunkLen), zPos);
    zPos += chunkLen;
  }
  writeU32BE(zlib, zPos, adler32(raw));

  const ihdr = new Uint8Array(13);
  writeU32BE(ihdr, 0, width);
  writeU32BE(ihdr, 4, totalHeight);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB color type
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdrChunk = makePngChunk('IHDR', ihdr);
  const idatChunk = makePngChunk('IDAT', zlib);
  const iendChunk = makePngChunk('IEND', new Uint8Array(0));

  const png = new Uint8Array(sig.length + ihdrChunk.length + idatChunk.length + iendChunk.length);
  let p = 0;
  png.set(sig, p);
  p += sig.length;
  png.set(ihdrChunk, p);
  p += ihdrChunk.length;
  png.set(idatChunk, p);
  p += idatChunk.length;
  png.set(iendChunk, p);
  return png;
}

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function uint8ToBase64(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;
    out += B64_CHARS[(triplet >>> 18) & 63];
    out += B64_CHARS[(triplet >>> 12) & 63];
    out += i + 1 < bytes.length ? B64_CHARS[(triplet >>> 6) & 63] : '=';
    out += i + 2 < bytes.length ? B64_CHARS[triplet & 63] : '=';
  }
  return out;
}

async function writeAndShareFile(bytes, filename, title, mimeType = 'application/octet-stream', uti) {
  const FileSystem = require('expo-file-system');
  const Sharing = require('expo-sharing');
  const { Share } = require('react-native');

  const safeName = String(filename || `bazaar_${Date.now()}`).replace(/[^a-zA-Z0-9._-]/g, '_');
  const fileUri = `${FileSystem.cacheDirectory}${safeName}`;
  const base64 = uint8ToBase64(bytes);

  await FileSystem.writeAsStringAsync(fileUri, base64, {
    encoding: FileSystem.EncodingType.Base64
  });

  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(fileUri, {
      mimeType,
      dialogTitle: title,
      ...(uti ? { UTI: uti } : {})
    });
    return fileUri;
  }

  let shareUrl = fileUri;
  try {
    if (typeof FileSystem.getContentUriAsync === 'function') {
      shareUrl = await FileSystem.getContentUriAsync(fileUri);
    }
  } catch {}

  await Share.share({
    url: shareUrl,
    title,
    message: `${title}: ${safeName}`
  });

  return fileUri;
}

export async function shareBazaarListPdf(data) {
  const bytes = generateBazaarListPdfBytes(data);
  const filename = buildBazaarExportFilename(data?.title, 'pdf');
  return writeAndShareFile(
    bytes,
    filename,
    `Bazaar List PDF - ${data?.title || 'Plan'}`,
    'application/pdf',
    'com.adobe.pdf'
  );
}

export async function shareBazaarListImage(data) {
  const bytes = generateBazaarListPngBytes(data);
  const filename = buildBazaarExportFilename(data?.title, 'png');
  return writeAndShareFile(
    bytes,
    filename,
    `Bazaar List Image - ${data?.title || 'Plan'}`,
    'image/png',
    'public.png'
  );
}
