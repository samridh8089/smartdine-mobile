import AsyncStorage from '@react-native-async-storage/async-storage';
import { Linking, Share, Alert } from 'react-native';
import { buildMobileKotEscPos, buildMobileReceiptEscPos } from './escposFormatter';

const PRINTER_STORAGE_KEY = '@smartdine_mobile_thermal_printer';

export async function getMobilePrinterConfig() {
  try {
    const raw = await AsyncStorage.getItem(PRINTER_STORAGE_KEY);
    if (!raw) return { mode: 'rawbt', paperWidth: '80mm', autoPrintKot: false };
    const parsed = JSON.parse(raw);
    return {
      mode: parsed?.mode || 'rawbt', // 'rawbt' | 'share'
      paperWidth: parsed?.paperWidth === '58mm' ? '58mm' : '80mm',
      autoPrintKot: parsed?.autoPrintKot === true,
    };
  } catch {
    return { mode: 'rawbt', paperWidth: '80mm', autoPrintKot: false };
  }
}

export async function saveMobilePrinterConfig(nextConfig) {
  const safe = {
    mode: nextConfig?.mode === 'share' ? 'share' : 'rawbt',
    paperWidth: nextConfig?.paperWidth === '58mm' ? '58mm' : '80mm',
    autoPrintKot: Boolean(nextConfig?.autoPrintKot),
  };
  await AsyncStorage.setItem(PRINTER_STORAGE_KEY, JSON.stringify(safe));
  return safe;
}

async function sendEscPosToPrinter({ base64, plainText, title, silentOnly = false }) {
  const cfg = await getMobilePrinterConfig();
  if (cfg.mode === 'rawbt') {
    const rawbtUri = `rawbt:base64,${base64}`;
    try {
      const canOpen = await Linking.canOpenURL(rawbtUri);
      if (canOpen) {
        await Linking.openURL(rawbtUri);
        return { ok: true, method: 'rawbt' };
      }
    } catch {}
  }

  if (silentOnly) {
    return { ok: false, method: 'skipped_silent_only' };
  }

  try {
    await Share.share({
      title: title || 'CleverOps Receipt',
      message: plainText,
    });
    return { ok: true, method: 'share' };
  } catch (err) {
    if (!silentOnly) {
      Alert.alert(
        'Printer Notice',
        'Install RawBT Print Service on Android for 1-tap Bluetooth/USB ESC/POS thermal printing, or use Share to print.'
      );
    }
    return { ok: false, method: 'error', error: err?.message };
  }
}

export async function printMobileKotTicket(kotInput, options = {}) {
  const cfg = await getMobilePrinterConfig();
  const payload = buildMobileKotEscPos({
    ...kotInput,
    paperWidth: kotInput?.paperWidth || cfg.paperWidth,
  });
  return sendEscPosToPrinter({
    ...payload,
    title: `KOT ${kotInput?.formattedOrderId || ''}`,
    silentOnly: Boolean(options?.silentOnly),
  });
}

export async function printMobileReceiptBill(receiptInput, options = {}) {
  const cfg = await getMobilePrinterConfig();
  const payload = buildMobileReceiptEscPos({
    ...receiptInput,
    paperWidth: receiptInput?.paperWidth || cfg.paperWidth,
  });
  return sendEscPosToPrinter({
    ...payload,
    title: `Bill ${receiptInput?.formattedOrderId || ''}`,
    silentOnly: Boolean(options?.silentOnly),
  });
}
