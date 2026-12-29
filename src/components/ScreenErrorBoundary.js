import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { errorHandler } from '../shared/errors/errorHandler';

export class ScreenErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, info) {
    errorHandler.logError(this.props.name || 'ScreenErrorBoundary', error, {
      componentStack: info?.componentStack ? String(info.componentStack).slice(0, 600) : undefined,
    });
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null });
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    if (this.props.fallback !== undefined) {
      return this.props.fallback;
    }

    const title = this.props.title || 'Something went wrong';
    const message =
      this.props.message ||
      'This screen encountered an error. Other tabs remain active — tap Try Again to reload.';

    return (
      <View style={styles.container}>
        <Ionicons name="warning-outline" size={44} color="#ef4444" style={styles.icon} />
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.msg}>{message}</Text>
        <TouchableOpacity style={styles.btn} onPress={this.handleReset}>
          <Text style={styles.btnText}>Try Again</Text>
        </TouchableOpacity>
      </View>
    );
  }
}

export function withScreenErrorBoundary(WrappedComponent, screenName) {
  function BoundedScreen(props) {
    return (
      <ScreenErrorBoundary name={screenName}>
        <WrappedComponent {...props} />
      </ScreenErrorBoundary>
    );
  }
  BoundedScreen.displayName = `Bounded(${screenName})`;
  if (WrappedComponent?.options) {
    BoundedScreen.options = WrappedComponent.options;
  }
  return BoundedScreen;
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#1e293b',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  icon: { marginBottom: 16 },
  title: { color: '#fff', fontSize: 20, fontWeight: '700', marginBottom: 8, textAlign: 'center' },
  msg: { color: '#94a3b8', fontSize: 13, textAlign: 'center', marginBottom: 28, lineHeight: 20 },
  btn: { backgroundColor: '#059669', paddingHorizontal: 24, paddingVertical: 12, borderRadius: 10 },
  btnText: { color: '#fff', fontWeight: '700', fontSize: 15 },
});

export default ScreenErrorBoundary;
