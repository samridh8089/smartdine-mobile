import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Text, TouchableOpacity, View } from 'react-native';

/**
 * Tactile spring switch using only GPU/native-driver transforms (translateX + horizontal squash).
 */
export function SquashSwitch({
  value,
  onValueChange,
  disabled = false,
  activeColor = '#059669',
  inactiveColor = '#cbd5e1',
  style,
}) {
  const slideAnim = useRef(new Animated.Value(value ? 1 : 0)).current;
  const squashAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.spring(slideAnim, {
        toValue: value ? 1 : 0,
        tension: 210,
        friction: 17,
        useNativeDriver: true,
      }),
      Animated.sequence([
        Animated.timing(squashAnim, {
          toValue: 1.24,
          duration: 85,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.spring(squashAnim, {
          toValue: 1,
          tension: 240,
          friction: 14,
          useNativeDriver: true,
        }),
      ]),
    ]).start();
  }, [value, slideAnim, squashAnim]);

  const translateX = slideAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 18],
  });

  const scaleY = squashAnim.interpolate({
    inputRange: [1, 1.24],
    outputRange: [1, 0.86],
  });

  return (
    <TouchableOpacity
      activeOpacity={0.9}
      disabled={disabled}
      accessibilityRole="switch"
      accessibilityState={{ checked: Boolean(value), disabled }}
      onPress={() => {
        if (!disabled && onValueChange) onValueChange(!value);
      }}
      style={[
        {
          width: 42,
          height: 24,
          borderRadius: 12,
          padding: 2,
          backgroundColor: value ? activeColor : inactiveColor,
          justifyContent: 'center',
          opacity: disabled ? 0.55 : 1,
        },
        style,
      ]}
    >
      <Animated.View
        style={{
          width: 20,
          height: 20,
          borderRadius: 10,
          backgroundColor: '#ffffff',
          shadowColor: '#000',
          shadowOpacity: 0.14,
          shadowRadius: 2,
          elevation: 2,
          transform: [{ translateX }, { scaleX: squashAnim }, { scaleY }],
        }}
      />
    </TouchableOpacity>
  );
}

/**
 * Native-driver sliding pill tab selector (`translateX` + `scaleX` only — safe with `useNativeDriver: true`).
 */
export function GlidingTabPill({
  items,
  activeKey,
  onSelect,
  containerStyle,
  tabStyle,
  textStyle,
  activeTextStyle,
  pillColor = '#ffffff',
  renderAccessory,
}) {
  const layoutsRef = useRef({});
  const [measuredKey, setMeasuredKey] = useState(null);
  const [pillHeight, setPillHeight] = useState(28);
  const baseWidth = 100;

  const translateX = useRef(new Animated.Value(0)).current;
  const scaleX = useRef(new Animated.Value(1)).current;
  const hasAnimatedRef = useRef(false);

  const animateTo = (key) => {
    const layout = layoutsRef.current[key];
    if (!layout || layout.width <= 0) return;

    const targetScale = layout.width / baseWidth;
    const targetTranslate = layout.x + layout.width / 2 - baseWidth / 2;
    setPillHeight(layout.height);
    setMeasuredKey(key);

    if (!hasAnimatedRef.current) {
      hasAnimatedRef.current = true;
      translateX.setValue(targetTranslate);
      scaleX.setValue(targetScale);
      return;
    }

    Animated.parallel([
      Animated.spring(translateX, {
        toValue: targetTranslate,
        tension: 210,
        friction: 22,
        useNativeDriver: true,
      }),
      Animated.spring(scaleX, {
        toValue: targetScale,
        tension: 210,
        friction: 22,
        useNativeDriver: true,
      }),
    ]).start();
  };

  useEffect(() => {
    animateTo(activeKey);
  }, [activeKey]);

  return (
    <View style={[{ position: 'relative', flexDirection: 'row' }, containerStyle]}>
      {measuredKey !== null && (
        <Animated.View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: 0,
            top: containerStyle?.padding ?? 4,
            width: baseWidth,
            height: pillHeight,
            borderRadius: 8,
            backgroundColor: pillColor,
            shadowColor: '#000',
            shadowOpacity: 0.06,
            shadowRadius: 4,
            elevation: 2,
            transform: [{ translateX }, { scaleX }],
          }}
        />
      )}

      {items.map((item) => {
        const isActive = item.key === activeKey;
        return (
          <TouchableOpacity
            key={item.key}
            activeOpacity={0.85}
            onPress={() => onSelect(item.key)}
            onLayout={(e) => {
              const { x, width, height } = e.nativeEvent.layout;
              layoutsRef.current[item.key] = { x, width, height };
              if (item.key === activeKey) {
                animateTo(activeKey);
              }
            }}
            style={[
              tabStyle,
              {
                zIndex: 1,
                backgroundColor: isActive && measuredKey === null ? pillColor : 'transparent',
              },
            ]}
          >
            <Text style={[textStyle, isActive && activeTextStyle]}>{item.label}</Text>
            {renderAccessory ? renderAccessory(item, isActive) : null}
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

/**
 * Touchable CTA displaying a looping native-driver progress highlight sweep while async work runs.
 */
export function ProgressStripeButton({
  loading = false,
  disabled = false,
  onPress,
  style,
  children,
}) {
  const [btnWidth, setBtnWidth] = useState(260);
  const sweepAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!loading) {
      sweepAnim.stopAnimation();
      sweepAnim.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.timing(sweepAnim, {
        toValue: 1,
        duration: 950,
        easing: Easing.inOut(Easing.ease),
        useNativeDriver: true,
      })
    );
    loop.start();
    return () => loop.stop();
  }, [loading, sweepAnim]);

  const translateX = sweepAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [-btnWidth, btnWidth],
  });

  return (
    <TouchableOpacity
      activeOpacity={0.88}
      disabled={disabled || loading}
      onPress={onPress}
      onLayout={(e) => {
        const w = e.nativeEvent.layout.width;
        if (w > 0) setBtnWidth(w);
      }}
      style={[{ position: 'relative', overflow: 'hidden' }, style]}
    >
      {loading && (
        <Animated.View
          pointerEvents="none"
          style={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            left: 0,
            width: Math.max(70, btnWidth * 0.42),
            backgroundColor: 'rgba(255, 255, 255, 0.22)',
            transform: [{ translateX }],
          }}
        />
      )}
      <View style={{ zIndex: 1 }}>{children}</View>
    </TouchableOpacity>
  );
}
