import { initializeApp } from 'firebase/app';
import {
  getAuth,
  signInWithPopup,
  GoogleAuthProvider,
  onAuthStateChanged,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const SCOPES = [
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/spreadsheets',
] as const;

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);

const provider = new GoogleAuthProvider();
for (const scope of SCOPES) {
  provider.addScope(scope);
}
provider.setCustomParameters({
  prompt: 'select_account',
});

const TOKEN_STORAGE_KEY = 'mcu_gw_session_token_v1';
// Google OAuth access tokens typically last ~60 min; keep a 5-min safety buffer.
const TOKEN_TTL_MS = 55 * 60 * 1000;

interface StoredTokenSession {
  uid: string;
  token: string;
  expiresAt: number;
}

let isSigningIn = false;
let cachedAccessToken: string | null = null;
let cachedTokenUid: string | null = null;
let cachedTokenExpiresAt = 0;

function readStoredSession(): StoredTokenSession | null {
  try {
    const raw = window.sessionStorage.getItem(TOKEN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredTokenSession>;
    if (
      typeof parsed.uid !== 'string' ||
      !parsed.uid ||
      typeof parsed.token !== 'string' ||
      !parsed.token ||
      typeof parsed.expiresAt !== 'number'
    ) {
      window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
      return null;
    }
    if (Date.now() >= parsed.expiresAt) {
      window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
      return null;
    }
    return {
      uid: parsed.uid,
      token: parsed.token,
      expiresAt: parsed.expiresAt,
    };
  } catch {
    return null;
  }
}

function writeStoredSession(uid: string, token: string): number {
  const expiresAt = Date.now() + TOKEN_TTL_MS;
  cachedAccessToken = token;
  cachedTokenUid = uid;
  cachedTokenExpiresAt = expiresAt;
  try {
    const payload: StoredTokenSession = { uid, token, expiresAt };
    window.sessionStorage.setItem(TOKEN_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or private-mode errors; keep in-memory token.
  }
  return expiresAt;
}

function clearStoredSession(): void {
  cachedAccessToken = null;
  cachedTokenUid = null;
  cachedTokenExpiresAt = 0;
  try {
    window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}

function getValidTokenForUid(uid: string): string | null {
  if (
    cachedAccessToken &&
    cachedTokenUid === uid &&
    Date.now() < cachedTokenExpiresAt
  ) {
    return cachedAccessToken;
  }
  const stored = readStoredSession();
  if (stored && stored.uid === uid) {
    cachedAccessToken = stored.token;
    cachedTokenUid = stored.uid;
    cachedTokenExpiresAt = stored.expiresAt;
    return stored.token;
  }
  if (stored && stored.uid !== uid) {
    clearStoredSession();
  }
  return null;
}

export const initAuth = (
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void
) => {
  return onAuthStateChanged(auth, async (user: User | null) => {
    if (user) {
      const validToken = getValidTokenForUid(user.uid);
      if (validToken) {
        onAuthSuccess?.(user, validToken);
      } else if (!isSigningIn) {
        clearStoredSession();
        onAuthFailure?.();
      }
    } else {
      clearStoredSession();
      onAuthFailure?.();
    }
  });
};

export const googleSignIn = async (): Promise<{ user: User; accessToken: string }> => {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Gagal mendapatkan token akses Google Workspace.');
    }
    writeStoredSession(result.user.uid, credential.accessToken);
    return { user: result.user, accessToken: credential.accessToken };
  } finally {
    isSigningIn = false;
  }
};

export const reauthGoogleSession = async (
  emailHint?: string
): Promise<{ user: User; accessToken: string }> => {
  const reauthProvider = new GoogleAuthProvider();
  for (const scope of SCOPES) {
    reauthProvider.addScope(scope);
  }
  if (emailHint) {
    reauthProvider.setCustomParameters({
      login_hint: emailHint,
    });
  }
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, reauthProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Gagal memperbarui token akses Google Workspace.');
    }
    writeStoredSession(result.user.uid, credential.accessToken);
    return { user: result.user, accessToken: credential.accessToken };
  } finally {
    isSigningIn = false;
  }
};

export const getAccessToken = async (): Promise<string | null> => {
  if (cachedAccessToken && Date.now() < cachedTokenExpiresAt) {
    return cachedAccessToken;
  }
  if (auth.currentUser) {
    return getValidTokenForUid(auth.currentUser.uid);
  }
  return null;
};

export const clearAccessToken = () => {
  clearStoredSession();
};

export const logout = async (): Promise<void> => {
  clearStoredSession();
  await auth.signOut();
};
