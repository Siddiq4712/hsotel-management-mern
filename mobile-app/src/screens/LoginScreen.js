import TouchableOpacity from '../components/common/Touchable';
import NoticeCloseButton from '../components/common/NoticeCloseButton';
import Button from '../components/common/Button';
import Input from '../components/common/Input';
import colors from '../theme/colors';
import { typography } from '../theme/typography';
import { Text } from '../components/common/ReferenceDesign';
import React, { useRef, useState } from 'react';
import { View, KeyboardAvoidingView, Platform, ScrollView, Keyboard, StatusBar, Image, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '../hooks/useAuth';
import { useTemporaryMessage } from '../hooks/useTemporaryMessage';
import { API_BASE_URL, authAPI } from '../api/api';
import { googleSignInMessage, signInRequestMessage } from '../../../shared/signInMessages.js';
import {
  User, Lock, Eye, EyeOff, Info, AlertCircle, ShieldCheck, Check, ArrowLeft, Type } from 'lucide-react-native';
import { AntDesign } from '@expo/vector-icons';

// GOOGLE AUTH IMPORTS
import * as WebBrowser from 'expo-web-browser';
import * as Linking from 'expo-linking';

// This is required to close the browser popup after redirect
WebBrowser.maybeCompleteAuthSession();

// Defined outside the screen so typing never remounts the input (keeps focus).
const Field = React.forwardRef(({ label, icon: Icon, secure, value, onChangeText, ...inputProps }, ref) => {
  const [focused, setFocused] = useState(false);
  const [hidden, setHidden] = useState(true);
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <View style={[styles.inputRow, focused && styles.inputRowFocused]}>
        <Icon size={20} color={focused ? colors.primary : colors.mutedText} />
        <Input
          ref={ref}
          style={styles.input}
          accessibilityLabel={label}
          value={value}
          onChangeText={onChangeText}
          secureTextEntry={secure && hidden}
          autoCapitalize="none"
          autoCorrect={false}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          {...inputProps}
        />
        {secure ? (
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={hidden ? `Show ${label.toLowerCase()}` : `Hide ${label.toLowerCase()}`}
            onPress={() => setHidden(h => !h)}
            hitSlop={8}
            style={styles.eye}
          >
            {hidden ? <Eye size={20} color={colors.mutedText} /> : <EyeOff size={20} color={colors.mutedText} />}
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  );
});
Field.displayName = 'Field';

const Rule = ({ met, children }) => (
  <View style={styles.rule} accessibilityLabel={`${children}: ${met ? 'done' : 'not yet'}`}>
    <View style={[styles.ruleDot, met && styles.ruleDotMet]}>
      {met ? <Check size={12} color={colors.card} strokeWidth={3} /> : null}
    </View>
    <Text style={[styles.ruleText, met && styles.ruleTextMet]}>{children}</Text>
  </View>
);

const ErrorBanner = ({ message, onDismiss }) => message ? (
  <View style={styles.error} accessibilityRole="alert" accessibilityLiveRegion="polite">
    <AlertCircle size={20} color={colors.danger} />
    <Text style={styles.errorText}>{message}</Text>
    <NoticeCloseButton onPress={onDismiss} />
  </View>
) : null;

const LoginScreen = ({ navigation }) => {
  const insets = useSafeAreaInsets();
  const [credentials, setCredentials] = useState({ userName: '', password: '' });
  const [parentSignIn, setParentSignIn] = useState(false);
  const [showError, setShowError] = useTemporaryMessage();
  const [busy, setBusy] = useState(''); // '', 'login', 'google' or 'activate'
  const [activationToken, setActivationToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const passwordRef = useRef(null);
  const confirmRef = useRef(null);

  const { login, completeExternalLogin } = useAuth();
  const showLoading = Boolean(busy);

  // --- STANDARD LOGIN ---
  const handleLogin = async () => {
    Keyboard.dismiss();
    setShowError('');

    if (!credentials.userName.trim()) {
      setShowError(parentSignIn
        ? 'Enter your registered mobile number.'
        : 'Enter your username or roll number.');
      return;
    }
    if (parentSignIn ? !credentials.password.trim() : !credentials.password) {
      setShowError(parentSignIn ? 'Enter the student’s date of birth.' : 'Enter your password.');
      return;
    }

    setBusy('login');
    try {
      const result = await login(parentSignIn
        ? { parentPhone: credentials.userName.trim(), studentDob: credentials.password.trim() }
        : credentials);
      if (result.activationToken) {
        setActivationToken(result.activationToken);
        setCredentials(current => ({ ...current, password: '' }));
      } else if (!result.success) {
        setShowError(result.message || 'Sign in failed.');
      }
    } catch (error) {
      console.error('Login exception:', error);
      setShowError(signInRequestMessage(error));
    } finally {
      setBusy('');
    }
  };

  const longEnough = newPassword.length >= 8;
  const matches = Boolean(confirmPassword) && newPassword === confirmPassword;

  const finishActivation = async () => {
    Keyboard.dismiss();
    setShowError('');
    if (!longEnough) {
      setShowError('Use at least 8 characters for the new password.');
      return;
    }
    if (!matches) {
      setShowError('New passwords do not match.');
      return;
    }
    setBusy('activate');
    try {
      const { data } = await authAPI.completeStudentActivation({ activationToken, newPassword, confirmPassword });
      const result = await completeExternalLogin(data.token, data.user);
      if (!result.success) setShowError('Password saved. Sign in with your new password.');
      setNewPassword('');
      setConfirmPassword('');
      setActivationToken('');
    } catch (error) {
      setShowError(signInRequestMessage(error, 'Unable to set your password. Try again.'));
    } finally {
      setBusy('');
    }
  };

  const backToSignIn = () => {
    setActivationToken(''); setNewPassword(''); setConfirmPassword(''); setShowError('');
  };

  // --- GOOGLE OAUTH LOGIN ---
  const handleGoogleLogin = async () => {
    setBusy('google');
    setShowError('');

    try {
      const { data: { verifier, challenge } } = await authAPI.googlePrepare();
      const authUrl = `${API_BASE_URL}/auth/google?client=mobile&challenge=${encodeURIComponent(challenge)}`;
      const result = await WebBrowser.openAuthSessionAsync(authUrl, 'hostelapp://auth/callback');

      if (result.type === 'success' && result.url) {
        const { code, error } = Linking.parse(result.url).queryParams || {};
        if (typeof code !== 'string') {
          setShowError(googleSignInMessage(error));
          return;
        }
        const { data } = await authAPI.googleExchange({ code, verifier });
        if (data.activationToken) setActivationToken(data.activationToken);
        else if (!(await completeExternalLogin(data.token, data.user)).success) {
          setShowError('Could not save your sign-in on this device. Try again.');
        }
      }
    } catch (error) {
      setShowError(signInRequestMessage(error, 'Unable to finish Google sign-in. Try again.'));
    } finally {
      setBusy('');
    }
  };

  const handleInputChange = (field, value) => {
    setCredentials(current => ({ ...current, [field]: value }));
    setShowError('');
  };

  const toggleParentSignIn = () => {
    setParentSignIn(current => !current);
    setCredentials({ userName: '', password: '' });
    setShowError('');
  };

  return (
    <>
      <StatusBar barStyle="light-content" backgroundColor={colors.primary} />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.screen}
      >
        <ScrollView
          contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 24 }]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
        >
          {/* BRAND HEADER */}
          <View style={[styles.hero, { paddingTop: insets.top + 32 }]}>
            <View style={styles.logoTile}>
              <Image source={require('../../assets/nec-logo.png')} style={styles.logo} />
            </View>
            <Text style={styles.college}>National Engineering College</Text>
            <Text style={styles.product}>Hostel Management</Text>
          </View>

          <View style={styles.body}>
            <View style={styles.card}>
              {activationToken ? (
                <>
                  <View style={styles.badge}>
                    <ShieldCheck size={26} color={colors.primary} />
                  </View>
                  <Text accessibilityRole="header" style={styles.title}>Set your password</Text>
                  <Text style={styles.subtitle}>
                    This is your first sign-in. Create a password to use from now on instead of your date of birth.
                  </Text>

                  <ErrorBanner message={showError} onDismiss={() => setShowError('')} />

                  <Field
                    label="New password"
                    icon={Lock}
                    secure
                    placeholder="At least 8 characters"
                    value={newPassword}
                    onChangeText={v => { setNewPassword(v); setShowError(''); }}
                    returnKeyType="next"
                    textContentType="newPassword"
                    autoComplete="new-password"
                    onSubmitEditing={() => confirmRef.current?.focus()}
                    blurOnSubmit={false}
                    autoFocus
                  />
                  <Field
                    ref={confirmRef}
                    label="Confirm password"
                    icon={Lock}
                    secure
                    placeholder="Re-enter new password"
                    value={confirmPassword}
                    onChangeText={v => { setConfirmPassword(v); setShowError(''); }}
                    returnKeyType="done"
                    textContentType="newPassword"
                    autoComplete="new-password"
                    onSubmitEditing={finishActivation}
                  />

                  <View style={styles.rules}>
                    <Rule met={longEnough}>At least 8 characters</Rule>
                    <Rule met={matches}>Both passwords match</Rule>
                    <Text style={styles.ruleNote}>Must be different from your date-of-birth password.</Text>
                  </View>

                  <Button
                    onPress={finishActivation}
                    loading={busy === 'activate'}
                    disabled={showLoading || !longEnough || !matches}
                    style={styles.primaryButton}
                  >
                    Save and sign in
                  </Button>
                  <TouchableOpacity
                    accessibilityRole="button"
                    onPress={backToSignIn}
                    disabled={showLoading}
                    style={styles.backLink}
                  >
                    <ArrowLeft size={18} color={colors.primary} />
                    <Text style={styles.linkText}>Back to sign in</Text>
                  </TouchableOpacity>
                </>
              ) : (
                <>
                  <Text accessibilityRole="header" style={styles.title}>{parentSignIn ? 'Parent sign-in' : 'Welcome back'}</Text>
                  {!parentSignIn && <Text style={styles.subtitle}>Sign in to continue to your hostel account.</Text>}

                  <ErrorBanner message={showError} onDismiss={() => setShowError('')} />

                  <Field
                    label={parentSignIn ? 'Registered mobile number' : 'Username or roll number'}
                    icon={User}
                    placeholder={parentSignIn ? 'Enter registered mobile number' : 'Enter username or roll number'}
                    value={credentials.userName}
                    onChangeText={v => handleInputChange('userName', v)}
                    returnKeyType="next"
                    textContentType={parentSignIn ? 'telephoneNumber' : 'username'}
                    autoComplete={parentSignIn ? 'tel' : 'username'}
                    keyboardType={parentSignIn ? 'phone-pad' : 'default'}
                    onSubmitEditing={() => passwordRef.current?.focus()}
                    blurOnSubmit={false}
                  />
                  <Field
                    ref={passwordRef}
                    label={parentSignIn ? 'Student date of birth' : 'Password'}
                    icon={Lock}
                    secure
                    placeholder={parentSignIn ? 'DDMMYYYY' : 'Enter your password'}
                    value={credentials.password}
                    onChangeText={v => handleInputChange('password', v)}
                    returnKeyType="go"
                    textContentType={parentSignIn ? 'none' : 'password'}
                    autoComplete={parentSignIn ? 'off' : 'password'}
                    maxLength={parentSignIn ? 10 : undefined}
                    onSubmitEditing={handleLogin}
                  />

                  {!parentSignIn && <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel="Forgot password"
                    onPress={() => navigation.navigate('ForgotPassword')}
                    disabled={showLoading}
                    style={styles.forgot}
                    hitSlop={8}
                  >
                    <Text style={styles.linkText}>Forgot password?</Text>
                  </TouchableOpacity>}

                  <Button
                    onPress={handleLogin}
                    loading={busy === 'login'}
                    disabled={showLoading}
                    style={styles.primaryButton}
                  >
                    Sign in
                  </Button>

                  <TouchableOpacity accessibilityRole="button" onPress={toggleParentSignIn}
                    disabled={showLoading} style={styles.backLink}>
                    <Text style={styles.linkText}>{parentSignIn ? 'Back to account sign-in' : 'Parent sign-in with mobile number'}</Text>
                  </TouchableOpacity>

                  {!parentSignIn && <>
                  <View style={styles.tip}>
                    <Info size={18} color={colors.primary} />
                    <Text style={styles.tipText}>
                      <Text style={styles.tipStrong}>First time? </Text>
                      Sign in with your roll number and your date of birth as the password (DDMMYYYY).
                    </Text>
                  </View>

                  <View style={styles.divider}>
                    <View style={styles.rule1} />
                    <Text style={styles.dividerText}>OR</Text>
                    <View style={styles.rule1} />
                  </View>

                  <Button
                    variant="secondary"
                    onPress={handleGoogleLogin}
                    loading={busy === 'google'}
                    disabled={showLoading}
                    accessibilityLabel="Continue with Google"
                  >
                    {busy === 'google' ? null : <AntDesign name="google" size={20} color={colors.google} />}
                    <Text style={styles.googleText}>Continue with Google</Text>
                  </Button>
                  </>}
                </>
              )}
            </View>

            <TouchableOpacity
              accessibilityRole="button"
              onPress={() => navigation.navigate('Settings')}
              style={styles.textSize}
            >
              <Type size={16} color={colors.mutedText} />
              <Text style={styles.textSizeLabel}>Text size</Text>
            </TouchableOpacity>
            <Text style={styles.footer}>© 2026 National Engineering College</Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </>
  );
};

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  scroll: { flexGrow: 1 },
  hero: {
    backgroundColor: colors.primary, alignItems: 'center', paddingHorizontal: 24, paddingBottom: 72,
    borderBottomLeftRadius: 28, borderBottomRightRadius: 28,
  },
  logoTile: {
    width: 72, height: 72, borderRadius: 20, backgroundColor: colors.card,
    alignItems: 'center', justifyContent: 'center', boxShadow: '0px 6px 16px rgba(23, 43, 77, 0.25)',
  },
  logo: { width: 58, height: 58, borderRadius: 14 },
  college: { marginTop: 14, color: colors.highlightText, fontSize: typography.heroTitle, fontWeight: '700', textAlign: 'center' },
  product: { marginTop: 4, color: colors.highlightDescription, fontSize: typography.body, textAlign: 'center' },
  body: { flex: 1, paddingHorizontal: 16, marginTop: -48, alignItems: 'center' },
  card: {
    width: '100%', maxWidth: 440, backgroundColor: colors.card, borderRadius: 20, padding: 24,
    borderWidth: 1, borderColor: colors.border, boxShadow: '0px 8px 24px rgba(23, 43, 77, 0.08)',
  },
  badge: {
    width: 52, height: 52, borderRadius: 16, backgroundColor: colors.primarySoft,
    alignItems: 'center', justifyContent: 'center', marginBottom: 14,
  },
  title: { color: colors.text, fontSize: typography.pageTitle, fontWeight: '700' },
  subtitle: { marginTop: 6, marginBottom: 20, color: colors.mutedText, fontSize: typography.body, lineHeight: 20 },
  error: {
    flexDirection: 'row', alignItems: 'flex-start', gap: 10, backgroundColor: colors.dangerSoft,
    borderWidth: 1, borderColor: colors.dangerBorder, borderRadius: 12, padding: 12, marginBottom: 16,
  },
  errorText: { flex: 1, color: colors.danger, fontSize: typography.body, fontWeight: '500' },
  field: { marginBottom: 16 },
  label: { marginBottom: 8, color: colors.text, fontSize: typography.header, fontWeight: '600' },
  inputRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 52, paddingHorizontal: 14,
    borderRadius: 12, borderWidth: 1.5, borderColor: colors.border, backgroundColor: colors.surface,
  },
  inputRowFocused: { borderColor: colors.primary, backgroundColor: colors.card },
  input: { flex: 1, minHeight: 50, paddingVertical: 12, backgroundColor: 'transparent' },
  eye: { padding: 4 },
  forgot: { alignSelf: 'flex-end', marginTop: -4, marginBottom: 20, paddingVertical: 4 },
  linkText: { color: colors.primary, fontSize: typography.body, fontWeight: '600' },
  primaryButton: { minHeight: 52, borderRadius: 14 },
  tip: {
    flexDirection: 'row', alignItems: 'flex-start', gap: 10, marginTop: 20, padding: 12,
    borderRadius: 12, backgroundColor: colors.primarySoft,
  },
  tipText: { flex: 1, color: colors.text, fontSize: typography.supporting, lineHeight: 18 },
  tipStrong: { fontWeight: '700', color: colors.text, fontSize: typography.supporting },
  divider: { flexDirection: 'row', alignItems: 'center', marginVertical: 20 },
  rule1: { flex: 1, height: 1, backgroundColor: colors.border },
  dividerText: { marginHorizontal: 12, color: colors.mutedText, fontSize: typography.supporting, fontWeight: '600' },
  googleText: { marginLeft: 10, color: colors.text, fontSize: typography.button, fontWeight: '600' },
  rules: { marginTop: 2, marginBottom: 20, gap: 8 },
  rule: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  ruleDot: {
    width: 20, height: 20, borderRadius: 10, borderWidth: 1.5, borderColor: colors.borderStrong,
    alignItems: 'center', justifyContent: 'center',
  },
  ruleDotMet: { backgroundColor: colors.success, borderColor: colors.success },
  ruleText: { color: colors.mutedText, fontSize: typography.body },
  ruleTextMet: { color: colors.success, fontWeight: '600' },
  ruleNote: { marginTop: 2, color: colors.mutedText, fontSize: typography.supporting },
  backLink: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 14, minHeight: 44 },
  textSize: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 20, minHeight: 44, paddingHorizontal: 12 },
  textSizeLabel: { color: colors.mutedText, fontSize: typography.body, fontWeight: '600' },
  footer: { marginTop: 8, color: colors.mutedText, fontSize: typography.supporting, textAlign: 'center' },
});

export default LoginScreen;
