import { Audio, InterruptionModeAndroid, InterruptionModeIOS } from 'expo-av';
import { Vibration, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Asset } from 'expo-asset';

const activeSounds = {};
const alarmEpochs = {};
const vibratingTypes = new Set();
let globalStopEpoch = 0;
let audioConfigured = false;
let preloadedSoundAsset = null;

let isMutedGlobal = false;
let isMutedLoaded = false;

export async function isAlarmMuted() {
  if (!isMutedLoaded) {
    try {
      const stored = await AsyncStorage.getItem('@cleverops_bell_muted');
      if (stored !== null) {
        isMutedGlobal = stored === 'true';
      }
    } catch (_) {}
    isMutedLoaded = true;
  }
  return isMutedGlobal;
}

export function isAlarmMutedSync() {
  return isMutedGlobal;
}

export async function setAlarmMuted(muted) {
  isMutedGlobal = Boolean(muted);
  isMutedLoaded = true;
  try {
    await AsyncStorage.setItem('@cleverops_bell_muted', muted ? 'true' : 'false');
  } catch (_) {}
  if (muted) {
    stopAllAlarms();
  }
}

async function configureAudio() {
  try {
    await Audio.setAudioModeAsync({
      allowsRecordingIOS: false,
      staysActiveInBackground: true,
      interruptionModeIOS: InterruptionModeIOS.DuckOthers,
      playsInSilentModeIOS: true,
      shouldDuckAndroid: true,
      interruptionModeAndroid: InterruptionModeAndroid.DuckOthers,
      playThroughEarpieceAndroid: false,
    });
    audioConfigured = true;
  } catch (e) {
    console.log('[AlarmManagerDiagnostics] Audio config warning:', e?.message);
  }
}

async function getSoundSource() {
  try {
    const requireAsset = require('../../../assets/order_tune.mp3');
    return requireAsset;
  } catch (e) {
    console.log('[AlarmManagerDiagnostics] getSoundSource error:', e?.message);
    return require('../../../assets/order_tune.mp3');
  }
}

export async function startAlarm(type = 'default', title = '', body = '') {
  const myEpoch = (alarmEpochs[type] = (alarmEpochs[type] || 0) + 1);
  const myGlobal = globalStopEpoch;
  const isStale = () => alarmEpochs[type] !== myEpoch || globalStopEpoch !== myGlobal;

  try {
    const muted = await isAlarmMuted();
    if (isStale()) return;
    if (muted) {
      console.log(`[AlarmManager] Sound skipped: Bell is muted globally (${type})`);
      return;
    }

    console.log(`[AlarmManagerDiagnostics] startAlarm called for type: ${type}`);
    await configureAudio();
    if (isStale()) return;

    if (activeSounds[type]) {
      const prevSound = activeSounds[type];
      delete activeSounds[type];
      try { await prevSound.stopAsync(); } catch {}
      try { await prevSound.unloadAsync(); } catch {}
    }
    if (isStale()) return;

    const soundSource = await getSoundSource();
    if (isStale()) return;

    const { sound } = await Audio.Sound.createAsync(
      soundSource,
      { isLooping: true, volume: 1.0, shouldPlay: true }
    );
    if (isStale()) {
      try { await sound.stopAsync(); } catch {}
      try { await sound.unloadAsync(); } catch {}
      return;
    }
    activeSounds[type] = sound;

    try {
      await sound.playAsync();
    } catch (pErr) {
      console.log(`[AlarmManagerDiagnostics] sound.playAsync warning: ${pErr?.message}`);
    }
    if (isStale()) {
      if (activeSounds[type] === sound) delete activeSounds[type];
      try { await sound.stopAsync(); } catch {}
      try { await sound.unloadAsync(); } catch {}
      return;
    }

    console.log(`[AlarmManagerDiagnostics] In-App Custom Bell playing (${type}): YES`);

    if (Platform.OS === 'android') {
      vibratingTypes.add(type);
      Vibration.vibrate([0, 500, 250, 500], true);
    }
  } catch (e) {
    console.log(`[AlarmManagerDiagnostics] In-App Custom Bell error (${type}):`, e?.message);
  }
}

export async function stopAlarm(type = 'default') {
  try {
    alarmEpochs[type] = (alarmEpochs[type] || 0) + 1;
    const soundToStop = activeSounds[type];
    const wasVibrating = vibratingTypes.delete(type);
    delete activeSounds[type];

    if (soundToStop || wasVibrating || (Object.keys(activeSounds).length === 0 && vibratingTypes.size === 0)) {
      if (vibratingTypes.size === 0) {
        Vibration.cancel();
      }
    }

    if (soundToStop) {
      await soundToStop.stopAsync().catch(() => {});
      await soundToStop.unloadAsync().catch(() => {});
    }
  } catch (e) {
    console.log(`[AlarmManager] stopAlarm error (${type}):`, e?.message);
  }
}

export async function stopAllAlarms() {
  try {
    globalStopEpoch += 1;
    vibratingTypes.clear();
    Vibration.cancel();
    const types = Object.keys(activeSounds);
    const soundsToStop = types.map((t) => activeSounds[t]);
    for (const type of types) {
      delete activeSounds[type];
    }
    for (const sound of soundsToStop) {
      try {
        await sound?.stopAsync?.();
        await sound?.unloadAsync?.();
      } catch {}
    }
  } catch (e) {
    console.log('[AlarmManager] stopAllAlarms error:', e?.message);
  }
}
