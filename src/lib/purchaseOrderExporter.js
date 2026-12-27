/**
 * Purchase Order PDF & Native Share Exporter (SmartDine Mobile APK)
 * Zero-dependency %PDF-1.4 writer matching bazaarListExporter.js.
 */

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

function encodeAscii(str) {
  const bytes = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    bytes[i] = code <= 255 ? code : 63;
  }
  return bytes;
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

export function generatePurchaseOrderPdfBytes({ restaurantName, po, vendor }) {
  const a4W = 595.28;
  const a4H = 841.89;
  const marginX = 34;
  const contentW = a4W - marginX * 2;
  const items = po?.items || [];

  const pageStreams = [];
  let s = '';
  let y = a4H - 36;

  const drawHeader = () => {
    s += `0.06 0.09 0.16 rg ${marginX} ${y - 18} ${contentW} 20 re f\n`;
    s += `BT /F2 8 Tf 1 1 1 rg ${marginX + 6} ${y - 11} Td (#) Tj ET\n`;
    s += `BT /F2 8 Tf 1 1 1 rg ${marginX + 28} ${y - 11} Td (ITEM NAME) Tj ET\n`;
    s += `BT /F2 8 Tf 1 1 1 rg ${marginX + 280} ${y - 11} Td (ORDER QTY) Tj ET\n`;
    s += `BT /F2 8 Tf 1 1 1 rg ${marginX + 370} ${y - 11} Td (EST. RATE) Tj ET\n`;
    s += `BT /F2 8 Tf 1 1 1 rg ${marginX + 455} ${y - 11} Td (EST. TOTAL) Tj ET\n`;
    y -= 22;
  };

  s += `0.06 0.09 0.16 rg ${marginX} ${y - 44} ${contentW} 50 re f\n`;
  s += `BT /F2 13 Tf 1 1 1 rg ${marginX + 12} ${y - 16} Td (${escapePdfLiteral(
    sanitizeAscii(`PURCHASE ORDER: ${po.po_number}`)
  )}) Tj ET\n`;
  s += `BT /F1 8.5 Tf 0.43 0.93 0.72 rg ${marginX + 12} ${y - 32} Td (${escapePdfLiteral(
    sanitizeAscii(`${restaurantName || 'CleverOps Kitchen'} | Vendor: ${po.vendor_name}${vendor?.gstin ? ` | GSTIN: ${vendor.gstin}` : ''}`)
  )}) Tj ET\n`;
  y -= 58;
  drawHeader();

  items.forEach((row, idx) => {
    const rowH = 22;
    if (y - rowH < 70) {
      pageStreams.push(s);
      s = '';
      y = a4H - 36;
      drawHeader();
    }
    if (idx % 2 === 1) s += `0.97 0.98 0.99 rg ${marginX} ${y - rowH} ${contentW} ${rowH} re f\n`;
    s += `BT /F1 8.5 Tf 0.40 0.45 0.55 rg ${marginX + 6} ${y - 14} Td (${idx + 1}) Tj ET\n`;
    s += `BT /F2 8.5 Tf 0.06 0.09 0.16 rg ${marginX + 28} ${y - 14} Td (${escapePdfLiteral(sanitizeAscii(row.item_name).slice(0, 40))}) Tj ET\n`;
    s += `BT /F2 8.5 Tf 0.06 0.09 0.16 rg ${marginX + 280} ${y - 14} Td (${escapePdfLiteral(sanitizeAscii(`${row.ordered_qty} ${row.unit}`))}) Tj ET\n`;
    s += `BT /F1 8.5 Tf 0.25 0.30 0.40 rg ${marginX + 370} ${y - 14} Td (${escapePdfLiteral(sanitizeAscii(Number(row.estimated_unit_cost || 0) > 0 ? `Rs.${Number(row.estimated_unit_cost).toFixed(2)}` : '-'))}) Tj ET\n`;
    const estAmt = Number(row.ordered_qty || 0) * Number(row.estimated_unit_cost || 0);
    s += `BT /F2 8.5 Tf 0.02 0.55 0.35 rg ${marginX + 455} ${y - 14} Td (${escapePdfLiteral(sanitizeAscii(estAmt > 0 ? `Rs.${estAmt.toFixed(2)}` : '-'))}) Tj ET\n`;
    y -= rowH;
  });

  if (y < 85) {
    pageStreams.push(s);
    s = '';
    y = a4H - 40;
  }
  y -= 8;
  s += `0.06 0.09 0.16 rg ${marginX} ${y - 26} ${contentW} 28 re f\n`;
  s += `BT /F2 9.5 Tf 1 1 1 rg ${marginX + 12} ${y - 16} Td (${escapePdfLiteral(`ITEMS: ${items.length}`)}) Tj ET\n`;
  s += `BT /F2 10.5 Tf 0.43 0.93 0.72 rg ${a4W - marginX - 180} ${y - 16} Td (${escapePdfLiteral(
    sanitizeAscii(`EST. TOTAL: Rs.${Number(po.total_estimated || 0).toFixed(2)}`)
  )}) Tj ET\n`;

  if (s) pageStreams.push(s);

  const objects = [];
  const offsets = [];
  const header = '%PDF-1.4\n';
  let currentOffset = header.length;
  const pushObj = (str) => {
    offsets.push(currentOffset);
    const b = encodeAscii(str);
    objects.push(b);
    currentOffset += b.length;
  };
  const pageNums = pageStreams.map((_, i) => 5 + i * 2);
  pushObj('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  pushObj(`2 0 obj\n<< /Type /Pages /Kids [${pageNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageStreams.length} >>\nendobj\n`);
  pushObj('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n');
  pushObj('4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n');
  pageStreams.forEach((streamStr, i) => {
    const pid = 5 + i * 2;
    const cid = pid + 1;
    pushObj(`${pid} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${a4W} ${a4H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${cid} 0 R >>\nendobj\n`);
    pushObj(`${cid} 0 obj\n<< /Length ${streamStr.length} >>\nstream\n${streamStr}endstream\nendobj\n`);
  });

  const totalObj = 1 + objects.length;
  const startXref = currentOffset;
  let xref = `xref\n0 ${totalObj}\n0000000000 65535 f \n`;
  offsets.forEach((off) => {
    xref += String(off).padStart(10, '0') + ' 00000 n \n';
  });
  xref += `trailer\n<< /Size ${totalObj} /Root 1 0 R >>\nstartxref\n${startXref}\n%%EOF`;

  const xrefBytes = encodeAscii(xref);
  const finalPdf = new Uint8Array(currentOffset + xrefBytes.length);
  finalPdf.set(encodeAscii(header), 0);
  let pos = header.length;
  for (const obj of objects) {
    finalPdf.set(obj, pos);
    pos += obj.length;
  }
  finalPdf.set(xrefBytes, pos);
  return finalPdf;
}

export async function sharePurchaseOrderPdf({ restaurantName, po, vendor }) {
  const FileSystem = require('expo-file-system');
  const Sharing = require('expo-sharing');
  const { Share } = require('react-native');

  const bytes = generatePurchaseOrderPdfBytes({ restaurantName, po, vendor });
  const safeName = String(po?.po_number || `PO_${Date.now()}`).replace(/[^a-zA-Z0-9._-]/g, '_') + '.pdf';
  const fileUri = `${FileSystem.cacheDirectory}${safeName}`;
  await FileSystem.writeAsStringAsync(fileUri, uint8ToBase64(bytes), {
    encoding: FileSystem.EncodingType.Base64,
  });

  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(fileUri, {
      mimeType: 'application/pdf',
      dialogTitle: `Purchase Order ${po?.po_number || ''}`,
      UTI: 'com.adobe.pdf',
    });
    return fileUri;
  }

  await Share.share({
    url: fileUri,
    title: `Purchase Order ${po?.po_number || ''}`,
    message: `Purchase Order ${po?.po_number || ''}`,
  });
  return fileUri;
}
