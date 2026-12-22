import React, { useEffect, useRef, useState } from 'react';
import { View, Text, Image, Animated, StyleSheet } from 'react-native';

const FUNNY_QUOTES = {
  need_email: [
    'Arre, pehle Email toh daalo! 👇',
    'Bina ID ke kitchen me entry nahi! 🐼',
    'Yahan Email likho, phir aage badhein!',
  ],
  need_password: [
    'Badhiya! Ab Password bhi daal do 👇',
    'Secret code likho, main pakka nahi dekhunga!',
    'Bas Password baaki hai boss! 🔑',
  ],
  cover: [
    'Haath upar! Pakka nahi dekh raha! 🙈',
    'Aankh band hai, aaram se likho!',
  ],
  peek: [
    'Arey! Show kyun kiya? Chupke se dekh liya! 👀',
    'Bas ek aankh se jhaank raha hoon!',
  ],
  ready: [
    'Sab set hai! Ab Sign In dabao! 🚀',
    'Panda ready, order ready — Sign In karo!',
  ],
  error: [
    'Oops! Ye email ya password galat lag raha hai! 😅',
  ],
  signed_in: [
    'Andar aa jao! Welcome back! 🎉',
  ],
};

export function PandaPointingPaw({ visible, target = 'email', emailTop = 2, passwordTop = 86 }) {
  const bobAnim = useRef(new Animated.Value(0)).current;
  const posTop = useRef(new Animated.Value(emailTop)).current;
  const opacityAnim = useRef(new Animated.Value(visible ? 1 : 0)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.timing(opacityAnim, {
        toValue: visible ? 1 : 0,
        duration: 220,
        useNativeDriver: false,
      }),
      Animated.spring(posTop, {
        toValue: target === 'email' ? emailTop : passwordTop,
        friction: 7,
        tension: 75,
        useNativeDriver: false,
      }),
    ]).start();
  }, [visible, target, emailTop, passwordTop, opacityAnim, posTop]);

  useEffect(() => {
    if (!visible) return undefined;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(bobAnim, { toValue: -5, duration: 420, useNativeDriver: true }),
        Animated.timing(bobAnim, { toValue: 0, duration: 420, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [visible, bobAnim]);

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.pointingWrap,
        {
          top: posTop,
          right: target === 'email' ? 14 : 112,
          opacity: opacityAnim,
        },
      ]}
    >
      <Animated.View style={{ alignItems: 'center', transform: [{ translateY: bobAnim }] }}>
        <View style={styles.pointingPalm}>
          <View style={styles.pointingPad} />
          <View style={styles.pointingToes}>
            <View style={styles.pointingToeDot} />
            <View style={styles.pointingToeDot} />
          </View>
        </View>
        <View style={styles.pointingFinger}>
          <View style={styles.pointingTipPad} />
        </View>
      </Animated.View>
    </Animated.View>
  );
}

export default function BambooPandaHeader({
  focusField = 'idle',
  showPassword = false,
  signedIn = false,
  hasError = false,
  emailLength = 0,
  passwordLength = 0,
  title = 'CleverOps',
  subtitle = 'Smart Restaurant Operations',
}) {
  const [quoteIdx, setQuoteIdx] = useState(0);

  const isCover = focusField === 'password' && !showPassword && !signedIn;
  const isPeek = focusField === 'password' && showPassword && !signedIn;
  const isEmail = focusField === 'email' && !signedIn;

  const needEmail = !signedIn && !hasError && emailLength === 0 && focusField !== 'password';
  const needPassword = !signedIn && !hasError && emailLength > 0 && passwordLength === 0 && focusField !== 'password';

  const moodKey = signedIn
    ? 'signed_in'
    : hasError
      ? 'error'
      : isPeek
        ? 'peek'
        : isCover
          ? 'cover'
          : needEmail
            ? 'need_email'
            : needPassword
              ? 'need_password'
              : 'ready';

  useEffect(() => {
    setQuoteIdx(0);
    const list = FUNNY_QUOTES[moodKey];
    if (list.length <= 1) return undefined;
    const timer = setInterval(() => {
      setQuoteIdx((prev) => (prev + 1) % list.length);
    }, 3400);
    return () => clearInterval(timer);
  }, [moodKey]);

  const activeQuote = FUNNY_QUOTES[moodKey][quoteIdx % FUNNY_QUOTES[moodKey].length];

  const leftPawY = useRef(new Animated.Value(0)).current;
  const leftPawX = useRef(new Animated.Value(0)).current;
  const leftPawRot = useRef(new Animated.Value(0)).current;

  const rightPawY = useRef(new Animated.Value(0)).current;
  const rightPawX = useRef(new Animated.Value(0)).current;
  const rightPawRot = useRef(new Animated.Value(0)).current;

  const pupilX = useRef(new Animated.Value(0)).current;
  const pupilY = useRef(new Animated.Value(0)).current;
  const headY = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const progress = Math.min(emailLength / 26, 1);
    const targetPupilX = isEmail
      ? -3.2 + progress * 6.4
      : needEmail
        ? 2.2
        : needPassword
          ? 0.5
          : isPeek
            ? 1.8
            : 0;
    const targetPupilY = isEmail || needEmail || needPassword ? 2.8 : isPeek ? 2.4 : isCover ? 1.5 : 0;

    Animated.parallel([
      Animated.timing(pupilX, { toValue: targetPupilX, duration: 130, useNativeDriver: true }),
      Animated.timing(pupilY, { toValue: targetPupilY, duration: 130, useNativeDriver: true }),
      Animated.spring(headY, { toValue: signedIn ? -4 : 0, friction: 6, tension: 80, useNativeDriver: true }),
      Animated.spring(leftPawY, {
        toValue: isCover || isPeek ? -48 : signedIn ? -3 : 0,
        friction: 7,
        tension: 90,
        useNativeDriver: true,
      }),
      Animated.spring(leftPawX, {
        toValue: isCover || isPeek ? 13 : signedIn ? -4 : 0,
        friction: 7,
        tension: 90,
        useNativeDriver: true,
      }),
      Animated.spring(leftPawRot, {
        toValue: isCover || isPeek ? 14 : signedIn ? -10 : 0,
        friction: 7,
        tension: 90,
        useNativeDriver: true,
      }),
      Animated.spring(rightPawY, {
        toValue: isCover ? -48 : isPeek ? -20 : needEmail || needPassword ? 22 : signedIn ? -3 : 0,
        friction: 7,
        tension: 90,
        useNativeDriver: true,
      }),
      Animated.spring(rightPawX, {
        toValue: isCover ? -13 : isPeek ? -4 : needEmail || needPassword ? 6 : signedIn ? 4 : 0,
        friction: 7,
        tension: 90,
        useNativeDriver: true,
      }),
      Animated.spring(rightPawRot, {
        toValue: isCover ? -14 : isPeek ? -22 : needEmail || needPassword ? 12 : signedIn ? 10 : 0,
        friction: 7,
        tension: 90,
        useNativeDriver: true,
      }),
    ]).start();
  }, [isCover, isPeek, isEmail, needEmail, needPassword, signedIn, emailLength, pupilX, pupilY, headY, leftPawY, leftPawX, leftPawRot, rightPawY, rightPawX, rightPawRot]);

  const leftRotStr = leftPawRot.interpolate({ inputRange: [-30, 30], outputRange: ['-30deg', '30deg'] });
  const rightRotStr = rightPawRot.interpolate({ inputRange: [-30, 30], outputRange: ['-30deg', '30deg'] });

  return (
    <View style={styles.wrapper}>
      <View style={styles.topBand} pointerEvents="none" />
      <View style={styles.midBand} pointerEvents="none" />

      {/* Decorative Bamboo Stalks */}
      <View style={[styles.bambooStalk, { left: 14, width: 10 }]} pointerEvents="none">
        <View style={[styles.bambooNode, { top: 46 }]} />
        <View style={[styles.bambooNode, { top: 108 }]} />
      </View>
      <View style={[styles.bambooStalk, { left: 32, top: 26, width: 6 }]} pointerEvents="none" />
      <View style={[styles.bambooLeaf, { left: 38, top: 38, transform: [{ rotate: '-22deg' }] }]} pointerEvents="none" />

      <View style={[styles.bambooStalk, { right: 14, width: 10 }]} pointerEvents="none">
        <View style={[styles.bambooNode, { top: 54 }]} />
        <View style={[styles.bambooNode, { top: 118 }]} />
      </View>
      <View style={[styles.bambooStalk, { right: 32, top: 16, width: 7 }]} pointerEvents="none" />
      <View style={[styles.bambooLeaf, { right: 38, top: 44, transform: [{ rotate: '22deg' }] }]} pointerEvents="none" />

      {/* Transparent CleverOps Logo Mark + Title */}
      <View style={styles.brandRow}>
        <Image source={require('../../assets/logo-mark.png')} style={styles.logoMark} />
        <View>
          <Text style={styles.brandTitle}>{title}</Text>
          <Text style={styles.brandSubtitle}>{subtitle}</Text>
        </View>
      </View>

      {/* Funny Quote Speech Bubble */}
      <View style={styles.quoteWrap}>
        <View style={[styles.quoteBubble, hasError && styles.quoteBubbleError]}>
          <Text style={[styles.quoteText, hasError && styles.quoteTextError]}>{activeQuote}</Text>
        </View>
        <View style={[styles.quoteTail, hasError && styles.quoteTailError]} />
      </View>

      {/* Panda Stage */}
      <View style={styles.stage}>
        <Animated.View style={[styles.headAnchor, { transform: [{ translateY: headY }] }]}>
          <View style={[styles.ear, { left: 42 }]}>
            <View style={styles.earInner} />
          </View>
          <View style={[styles.ear, { right: 42 }]}>
            <View style={styles.earInner} />
          </View>

          <View style={styles.face}>
            <View style={styles.eyesRow}>
              <View style={[styles.eyePatch, { transform: [{ rotate: '-18deg' }] }]}>
                {signedIn ? (
                  <View style={styles.happyEyeArc} />
                ) : (
                  <View style={styles.eyeWhite}>
                    <Animated.View
                      style={[
                        styles.pupil,
                        { transform: [{ translateX: pupilX }, { translateY: pupilY }] },
                      ]}
                    >
                      <View style={styles.catchlight} />
                    </Animated.View>
                  </View>
                )}
              </View>

              <View style={[styles.eyePatch, { transform: [{ rotate: '18deg' }] }]}>
                {signedIn ? (
                  <View style={styles.happyEyeArc} />
                ) : (
                  <View style={styles.eyeWhite}>
                    <Animated.View
                      style={[
                        styles.pupil,
                        { transform: [{ translateX: pupilX }, { translateY: pupilY }] },
                      ]}
                    >
                      <View style={styles.catchlight} />
                    </Animated.View>
                  </View>
                )}
              </View>
            </View>

            <View style={styles.midFaceRow}>
              <View style={styles.cheek} />
              <View style={styles.nose} />
              <View style={styles.cheek} />
            </View>

            {signedIn ? (
              <View style={styles.mouthHappy} />
            ) : hasError ? (
              <View style={styles.mouthError} />
            ) : (
              <View style={styles.mouthNeutral} />
            )}
          </View>
        </Animated.View>

        <Animated.View
          style={[
            styles.paw,
            styles.pawLeft,
            {
              transform: [
                { translateX: leftPawX },
                { translateY: leftPawY },
                { rotate: leftRotStr },
              ],
            },
          ]}
        >
          <View style={styles.pawToesRow}>
            <View style={styles.pawToe} />
            <View style={[styles.pawToe, { marginTop: -3 }]} />
            <View style={styles.pawToe} />
          </View>
          <View style={styles.pawPadMain} />
        </Animated.View>

        <Animated.View
          style={[
            styles.paw,
            styles.pawRight,
            {
              transform: [
                { translateX: rightPawX },
                { translateY: rightPawY },
                { rotate: rightRotStr },
              ],
            },
          ]}
        >
          <View style={styles.pawToesRow}>
            <View style={styles.pawToe} />
            <View style={[styles.pawToe, { marginTop: -3 }]} />
            <View style={styles.pawToe} />
          </View>
          <View style={styles.pawPadMain} />
        </Animated.View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    width: '100%',
    backgroundColor: '#ecfdf5',
    paddingTop: 14,
    alignItems: 'center',
    overflow: 'hidden',
  },
  topBand: {
    ...StyleSheet.absoluteFillObject,
    bottom: '45%',
    backgroundColor: '#d1fae5',
  },
  midBand: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 22,
    backgroundColor: '#f8fafc',
    opacity: 0.75,
  },
  bambooStalk: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    backgroundColor: '#10b981',
    opacity: 0.28,
    borderRadius: 4,
  },
  bambooNode: {
    position: 'absolute',
    left: -1,
    right: -1,
    height: 2,
    backgroundColor: '#059669',
  },
  bambooLeaf: {
    position: 'absolute',
    width: 24,
    height: 9,
    borderRadius: 9,
    backgroundColor: '#10b981',
    opacity: 0.3,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 8,
    zIndex: 5,
  },
  logoMark: {
    width: 34,
    height: 34,
    resizeMode: 'contain',
  },
  brandTitle: {
    fontSize: 20,
    fontWeight: '900',
    color: '#0f172a',
    lineHeight: 22,
    letterSpacing: -0.4,
  },
  brandSubtitle: {
    fontSize: 11,
    fontWeight: '600',
    color: '#047857',
    marginTop: 1,
  },
  quoteWrap: {
    alignItems: 'center',
    paddingHorizontal: 16,
    marginBottom: 2,
    zIndex: 10,
  },
  quoteBubble: {
    backgroundColor: 'rgba(255,255,255,0.96)',
    borderWidth: 1,
    borderColor: '#a7f3d0',
    borderRadius: 16,
    paddingVertical: 5,
    paddingHorizontal: 14,
  },
  quoteBubbleError: {
    backgroundColor: '#fef2f2',
    borderColor: '#fecaca',
  },
  quoteText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#065f46',
    textAlign: 'center',
  },
  quoteTextError: {
    color: '#b91c1c',
  },
  quoteTail: {
    width: 9,
    height: 9,
    backgroundColor: '#ffffff',
    borderRightWidth: 1,
    borderBottomWidth: 1,
    borderColor: '#a7f3d0',
    transform: [{ rotate: '45deg' }],
    marginTop: -5,
  },
  quoteTailError: {
    backgroundColor: '#fef2f2',
    borderColor: '#fecaca',
  },
  stage: {
    width: 200,
    height: 104,
    alignItems: 'center',
    justifyContent: 'flex-end',
    position: 'relative',
    zIndex: 10,
  },
  headAnchor: {
    width: 200,
    height: 102,
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  ear: {
    position: 'absolute',
    top: 6,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#1e293b',
    alignItems: 'center',
    justifyContent: 'center',
  },
  earInner: {
    width: 13,
    height: 13,
    borderRadius: 6.5,
    backgroundColor: '#475569',
    opacity: 0.45,
  },
  face: {
    width: 102,
    height: 84,
    borderRadius: 46,
    backgroundColor: '#ffffff',
    borderWidth: 2.5,
    borderColor: '#1e293b',
    alignItems: 'center',
    paddingTop: 18,
    marginBottom: -4,
  },
  eyesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  eyePatch: {
    width: 26,
    height: 30,
    borderRadius: 14,
    backgroundColor: '#1e293b',
    alignItems: 'center',
    justifyContent: 'center',
  },
  eyeWhite: {
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: '#ffffff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pupil: {
    width: 8.5,
    height: 8.5,
    borderRadius: 4.5,
    backgroundColor: '#0f172a',
    alignItems: 'flex-end',
    paddingTop: 1.5,
    paddingRight: 1.5,
  },
  catchlight: {
    width: 2.6,
    height: 2.6,
    borderRadius: 1.3,
    backgroundColor: '#ffffff',
  },
  happyEyeArc: {
    width: 13,
    height: 7,
    borderTopLeftRadius: 8,
    borderTopRightRadius: 8,
    borderWidth: 2.5,
    borderBottomWidth: 0,
    borderColor: '#ffffff',
    marginTop: 2,
  },
  midFaceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: 68,
    marginTop: 1,
  },
  cheek: {
    width: 13,
    height: 8,
    borderRadius: 5,
    backgroundColor: '#fda4af',
    opacity: 0.72,
  },
  nose: {
    width: 12,
    height: 8,
    borderRadius: 5,
    backgroundColor: '#1e293b',
  },
  mouthNeutral: {
    width: 16,
    height: 6,
    borderBottomLeftRadius: 8,
    borderBottomRightRadius: 8,
    borderWidth: 2,
    borderTopWidth: 0,
    borderColor: '#1e293b',
    marginTop: 2,
  },
  mouthHappy: {
    width: 18,
    height: 9,
    borderBottomLeftRadius: 10,
    borderBottomRightRadius: 10,
    backgroundColor: '#fb7185',
    borderWidth: 2,
    borderColor: '#1e293b',
    marginTop: 2,
  },
  mouthError: {
    width: 16,
    height: 6,
    borderTopLeftRadius: 8,
    borderTopRightRadius: 8,
    borderWidth: 2,
    borderBottomWidth: 0,
    borderColor: '#1e293b',
    marginTop: 4,
  },
  paw: {
    position: 'absolute',
    bottom: -12,
    width: 30,
    height: 34,
    borderRadius: 15,
    backgroundColor: '#1e293b',
    borderWidth: 1.5,
    borderColor: '#0f172a',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 20,
  },
  pawLeft: {
    left: 52,
  },
  pawRight: {
    right: 52,
  },
  pawToesRow: {
    flexDirection: 'row',
    gap: 3,
    marginBottom: 2,
  },
  pawToe: {
    width: 4.5,
    height: 4.5,
    borderRadius: 2.5,
    backgroundColor: '#fda4af',
    opacity: 0.92,
  },
  pawPadMain: {
    width: 14,
    height: 11,
    borderRadius: 6,
    backgroundColor: '#fda4af',
    opacity: 0.92,
  },
  pointingWrap: {
    position: 'absolute',
    zIndex: 35,
  },
  pointingPalm: {
    width: 28,
    height: 26,
    borderRadius: 14,
    backgroundColor: '#1e293b',
    borderWidth: 1.5,
    borderColor: '#0f172a',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pointingPad: {
    width: 12,
    height: 9,
    borderRadius: 5,
    backgroundColor: '#fda4af',
    opacity: 0.92,
  },
  pointingToes: {
    position: 'absolute',
    bottom: 2,
    width: 22,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  pointingToeDot: {
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#fda4af',
    opacity: 0.9,
  },
  pointingFinger: {
    width: 10,
    height: 13,
    borderRadius: 5,
    backgroundColor: '#1e293b',
    borderWidth: 1.2,
    borderColor: '#0f172a',
    marginTop: -5,
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingBottom: 2,
  },
  pointingTipPad: {
    width: 5,
    height: 4,
    borderRadius: 2.5,
    backgroundColor: '#fda4af',
    opacity: 0.95,
  },
});
