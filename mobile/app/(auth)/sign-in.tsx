import React, { useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useAuth } from "../../src/context/AuthContext";
import { validateEmailInput, validatePhoneInput, validateSafeText } from "../../src/utils/validation";
import { Colors, FontFamily, Radii, Spacing, TouchTarget } from "../../src/theme/tokens";

export default function SignInScreen() {
  const { signIn, signUp, loginAsDemo } = useAuth();

  const [isSignUp, setIsSignUp] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  const validateForm = (): { email: string; displayName: string; phoneNumber: string } | null => {
    setErrorMessage(null);
    const emailCheck = validateEmailInput(email);
    if (!emailCheck.valid) {
      setErrorMessage(emailCheck.error || "Please enter a valid email address.");
      return null;
    }
    if (!password || password.length < (isSignUp ? 8 : 6)) {
      setErrorMessage(
        isSignUp
          ? "Password must be at least 8 characters with letters and numbers."
          : "Password must be at least 6 characters long."
      );
      return null;
    }
    if (isSignUp) {
      if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
        setErrorMessage("Password must include at least one letter and one number.");
        return null;
      }
      const nameCheck = validateSafeText(displayName, "Full name", { minLen: 2, maxLen: 80 });
      if (!nameCheck.valid) {
        setErrorMessage(nameCheck.error || "Enter a valid full name.");
        return null;
      }
      const phoneCheck = validatePhoneInput(phoneNumber);
      if (!phoneCheck.valid) {
        setErrorMessage(phoneCheck.error || "Enter a valid mobile number.");
        return null;
      }
      if (password !== confirmPassword) {
        setErrorMessage("Passwords do not match.");
        return null;
      }
      return {
        email: emailCheck.normalized,
        displayName: nameCheck.normalized,
        phoneNumber: phoneCheck.normalized,
      };
    }
    return { email: emailCheck.normalized, displayName: displayName.trim(), phoneNumber: phoneNumber.trim() };
  };

  const handleSubmit = async () => {
    const validated = validateForm();
    if (!validated) return;
    setLoading(true);
    setErrorMessage(null);
    setInfoMessage(null);
    try {
      if (isSignUp) {
        const res = await signUp(validated.email, password, validated.displayName, validated.phoneNumber);
        if (res.error) {
          setErrorMessage(res.error);
        } else if (res.needsEmailConfirmation) {
          setInfoMessage("Account created. Confirm your email before signing in.");
          setIsSignUp(false);
        }
      } else {
        const res = await signIn(validated.email, password);
        if (res.error) setErrorMessage(res.error);
      }
    } catch (err: any) {
      setErrorMessage(err?.message || "Authentication failed.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
          <View style={styles.headerContainer}>
            <View style={styles.badgeContainer}>
              <Ionicons name="shield-checkmark" size={16} color={Colors.primary} />
              <Text style={styles.badgeText}>Citizen Safety</Text>
            </View>
            <Text style={styles.titleText}>{isSignUp ? "Create your account" : "Welcome back"}</Text>
            <Text style={styles.subtitleText}>
              {isSignUp
                ? "Register to enable cloud incidents, guardian invites, and push alerts."
                : "Sign in to access protection controls and linked guardians."}
            </Text>
          </View>

          <View style={styles.cardContainer}>
            {infoMessage ? (
              <View style={styles.infoBox}>
                <Ionicons name="checkmark-circle-outline" size={16} color={Colors.primary} />
                <Text style={styles.infoText}>{infoMessage}</Text>
              </View>
            ) : null}

            {errorMessage ? (
              <View style={styles.errorBox}>
                <Ionicons name="alert-circle-outline" size={16} color={Colors.warning} />
                <Text style={styles.errorText}>{errorMessage}</Text>
              </View>
            ) : null}

            {isSignUp ? (
              <>
                <Text style={styles.inputLabel}>Full name</Text>
                <TextInput
                  style={styles.input}
                  placeholder="Your name"
                  placeholderTextColor={Colors.textSecondary}
                  value={displayName}
                  onChangeText={setDisplayName}
                />
                <Text style={styles.inputLabel}>Phone number</Text>
                <TextInput
                  style={styles.input}
                  placeholder="+91 98765 43210"
                  placeholderTextColor={Colors.textSecondary}
                  value={phoneNumber}
                  onChangeText={setPhoneNumber}
                  keyboardType="phone-pad"
                />
              </>
            ) : null}

            <Text style={styles.inputLabel}>Email address</Text>
            <TextInput
              style={styles.input}
              placeholder="name@example.com"
              placeholderTextColor={Colors.textSecondary}
              value={email}
              onChangeText={setEmail}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
            />

            <Text style={styles.inputLabel}>Password</Text>
            <TextInput
              style={styles.input}
              placeholder="Password"
              placeholderTextColor={Colors.textSecondary}
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              autoCapitalize="none"
            />

            {isSignUp ? (
              <>
                <Text style={styles.inputLabel}>Confirm password</Text>
                <TextInput
                  style={styles.input}
                  placeholder="Confirm password"
                  placeholderTextColor={Colors.textSecondary}
                  value={confirmPassword}
                  onChangeText={setConfirmPassword}
                  secureTextEntry
                  autoCapitalize="none"
                />
              </>
            ) : null}

            <TouchableOpacity
              style={[styles.submitButton, loading && styles.disabledButton]}
              onPress={() => void handleSubmit()}
              disabled={loading}
              accessibilityRole="button"
              accessibilityLabel={isSignUp ? "Create account" : "Sign in"}
            >
              {loading ? (
                <ActivityIndicator color={Colors.textOnPrimary} />
              ) : (
                <Text style={styles.submitButtonText}>
                  {isSignUp ? "Create account" : "Sign in"}
                </Text>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.toggleButton}
              onPress={() => {
                setIsSignUp((v) => !v);
                setErrorMessage(null);
              }}
              accessibilityRole="button"
            >
              <Text style={styles.toggleText}>
                {isSignUp ? "Already have an account? " : "Need an account? "}
                <Text style={styles.toggleHighlight}>{isSignUp ? "Sign in" : "Sign up"}</Text>
              </Text>
            </TouchableOpacity>

            <View style={styles.dividerContainer}>
              <View style={styles.dividerLine} />
              <Text style={styles.dividerText}>Local demo</Text>
              <View style={styles.dividerLine} />
            </View>

            <TouchableOpacity
              style={styles.demoButton}
              onPress={() =>
                loginAsDemo(displayName.trim() || "Demo user", email.trim() || "demo@local.invalid")
              }
              accessibilityRole="button"
              accessibilityLabel="Continue in local demo mode without cloud sync"
            >
              <Text style={styles.demoButtonText}>Continue in demo mode (local only)</Text>
              <Text style={styles.demoButtonSub}>
                Server invites, journey sync, and FCM push are disabled in demo mode.
              </Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: Colors.background },
  flex: { flex: 1 },
  scrollContent: {
    paddingHorizontal: Spacing.xl,
    paddingVertical: Spacing.xxl,
    justifyContent: "center",
    minHeight: "100%",
  },
  headerContainer: { alignItems: "center", marginBottom: Spacing.xl },
  badgeContainer: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.xs,
    backgroundColor: Colors.surfaceMuted,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.xs,
    borderRadius: Radii.pill,
    borderWidth: 1,
    borderColor: Colors.border,
    marginBottom: Spacing.md,
  },
  badgeText: { color: Colors.primary, fontSize: 13, fontWeight: "700" },
  titleText: {
    color: Colors.textPrimary,
    fontSize: 26,
    fontWeight: "800",
    fontFamily: FontFamily.heading,
    textAlign: "center",
  },
  subtitleText: {
    color: Colors.textSecondary,
    fontSize: 14,
    textAlign: "center",
    lineHeight: 20,
    marginTop: Spacing.xs,
  },
  cardContainer: {
    backgroundColor: Colors.surfaceMuted,
    borderRadius: Radii.panel,
    padding: Spacing.xl,
    borderWidth: 1,
    borderColor: Colors.border,
    gap: Spacing.xs,
  },
  errorBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.xs,
    backgroundColor: Colors.warningSoft,
    borderWidth: 1,
    borderColor: Colors.warningBorder,
    borderRadius: Radii.control,
    padding: Spacing.md,
    marginBottom: Spacing.sm,
  },
  errorText: { color: Colors.textPrimary, fontSize: 13, flex: 1 },
  infoBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.xs,
    backgroundColor: Colors.primarySoft,
    borderWidth: 1,
    borderColor: Colors.primaryBorder,
    borderRadius: Radii.control,
    padding: Spacing.md,
    marginBottom: Spacing.sm,
  },
  infoText: { color: Colors.textPrimary, fontSize: 13, flex: 1 },
  inputLabel: { color: Colors.textSecondary, fontSize: 13, fontWeight: "600", marginTop: Spacing.sm },
  input: {
    minHeight: TouchTarget.min,
    backgroundColor: Colors.backgroundDeep,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: Radii.control,
    paddingHorizontal: Spacing.md,
    color: Colors.textPrimary,
    fontSize: 15,
  },
  submitButton: {
    minHeight: TouchTarget.large,
    backgroundColor: Colors.primary,
    borderRadius: Radii.control,
    alignItems: "center",
    justifyContent: "center",
    marginTop: Spacing.lg,
  },
  disabledButton: { opacity: 0.6 },
  submitButtonText: { color: Colors.textOnPrimary, fontSize: 15, fontWeight: "800" },
  toggleButton: { minHeight: TouchTarget.min, alignItems: "center", justifyContent: "center" },
  toggleText: { color: Colors.textSecondary, fontSize: 14 },
  toggleHighlight: { color: Colors.primary, fontWeight: "700" },
  dividerContainer: { flexDirection: "row", alignItems: "center", marginVertical: Spacing.sm },
  dividerLine: { flex: 1, height: 1, backgroundColor: Colors.border },
  dividerText: { color: Colors.textSecondary, fontSize: 12, paddingHorizontal: Spacing.md },
  demoButton: {
    minHeight: TouchTarget.large,
    backgroundColor: Colors.surface,
    borderColor: Colors.warningBorder,
    borderWidth: 1,
    borderRadius: Radii.control,
    padding: Spacing.md,
    alignItems: "center",
    gap: 2,
  },
  demoButtonText: { color: Colors.warning, fontSize: 14, fontWeight: "700" },
  demoButtonSub: { color: Colors.textSecondary, fontSize: 11, textAlign: "center" },
});
