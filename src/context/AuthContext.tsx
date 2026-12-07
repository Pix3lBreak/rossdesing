import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import {
  auth,
  BOOTSTRAPPED_ADMIN_EMAIL,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from '../config/firebase';

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  isAdmin: boolean;
  adminUnlocked: boolean;
  authError: string | null;
  verifyAdminCredentials: (username: string, password: string) => boolean;
  loginWithGoogle: () => Promise<void>;
  switchGoogleAccount: () => Promise<void>;
  logout: () => Promise<void>;
}

const ADMIN_SESSION_KEY = 'psp_admin_unlocked_v1';
const ADMIN_EXPECTED_USER = 'ADMIN';
const ADMIN_EXPECTED_PASS = 'adminRF2026';

const AuthContext = createContext<AuthContextValue | null>(null);

function formatGoogleAuthError(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  const host = typeof window !== 'undefined' ? window.location.hostname : '';

  switch (code) {
    case 'auth/popup-blocked':
      return 'El navegador bloqueó la ventana emergente de Google. Permite las ventanas emergentes o abre el panel en una pestaña nueva e inténtalo de nuevo.';
    case 'auth/popup-closed-by-user':
      return 'Cerraste la ventana de Google antes de completar el inicio de sesión. Haz clic nuevamente en Continuar con Google.';
    case 'auth/cancelled-popup-request':
      return 'Se canceló la solicitud anterior de inicio de sesión. Haz clic una vez en Continuar con Google.';
    case 'auth/unauthorized-domain':
      return `El dominio actual (${host}) no está autorizado en Firebase Authentication. Agrégalo en Firebase Console → Authentication → Settings → Authorized domains o abre la URL publicada de la app.`;
    case 'auth/network-request-failed':
      return 'Error de conexión con Google/Firebase. Verifica tu internet e inténtalo nuevamente.';
    case 'auth/operation-not-supported-in-this-environment':
      return 'Este navegador o vista embebida no permite ventanas emergentes de Google. Abre el panel en una pestaña nueva del navegador.';
    default:
      return err instanceof Error ? err.message : 'No se pudo completar el inicio de sesión con Google.';
  }
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [isAdmin, setIsAdmin] = useState(false);
  const [adminUnlocked, setAdminUnlocked] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem(ADMIN_SESSION_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    void getRedirectResult(auth).catch((err) => {
      setAuthError(formatGoogleAuthError(err));
    });

    const unsub = onAuthStateChanged(auth, async (currentUser) => {
      setUser(currentUser);
      setAuthError(null);
      if (!currentUser) {
        setIsAdmin(false);
        setLoading(false);
        return;
      }

      try {
        const isOwnerEmail =
          currentUser.emailVerified &&
          currentUser.email?.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();

        const adminPath = `admins/${currentUser.uid}`;
        const adminRef = doc(db, 'admins', currentUser.uid);

        if (isOwnerEmail) {
          // Owner email already satisfies isBootstrappedOwner() in Firestore rules.
          setIsAdmin(true);
          try {
            const snap = await getDoc(adminRef);
            if (!snap.exists()) {
              await setDoc(adminRef, {
                uid: currentUser.uid,
                email: currentUser.email || BOOTSTRAPPED_ADMIN_EMAIL,
                displayName: (currentUser.displayName || 'Administrador').slice(0, 120),
                role: 'owner',
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
            }
          } catch (err) {
            console.warn('No se pudo sincronizar admins/{uid} (continuando como owner):', err);
          }
        } else if (currentUser.emailVerified) {
          try {
            const adminSnap = await getDoc(adminRef);
            setIsAdmin(adminSnap.exists());
            if (!adminSnap.exists()) {
              setAuthError(
                `Acceso denegado: iniciaste sesión con ${currentUser.email}, pero la cuenta propietaria autorizada es ${BOOTSTRAPPED_ADMIN_EMAIL}.`
              );
            }
          } catch (err) {
            setIsAdmin(false);
            setAuthError(
              `Acceso denegado: la cuenta ${currentUser.email} no tiene permisos de administrador. Inicia sesión con ${BOOTSTRAPPED_ADMIN_EMAIL}.`
            );
            handleFirestoreError(err, OperationType.GET, adminPath);
          }
        } else {
          setIsAdmin(false);
          setAuthError('Se requiere una cuenta de Google con correo verificado.');
        }
      } catch (err) {
        console.error('Error verifying admin privileges:', err);
        setIsAdmin(false);
        setAuthError(
          err instanceof Error
            ? err.message
            : 'No se pudieron verificar los permisos de administrador en Firebase.'
        );
      } finally {
        setLoading(false);
      }
    });

    return () => unsub();
  }, []);

  const verifyAdminCredentials = (username: string, password: string): boolean => {
    const valid =
      username.trim().toUpperCase() === ADMIN_EXPECTED_USER &&
      password.trim() === ADMIN_EXPECTED_PASS;
    if (valid) {
      setAdminUnlocked(true);
      setAuthError(null);
      try {
        sessionStorage.setItem(ADMIN_SESSION_KEY, 'true');
      } catch {
        // Ignore sessionStorage errors in restricted frames
      }
      return true;
    }
    setAuthError('Usuario o contraseña incorrectos. Verifica tus credenciales de administrador.');
    return false;
  };

  const loginWithGoogle = async () => {
    setAuthError(null);
    googleProvider.setCustomParameters({ prompt: 'select_account' });
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code || '')
          : '';
      const isTopWindow = typeof window !== 'undefined' && window.self === window.top;

      if (
        isTopWindow &&
        (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment')
      ) {
        try {
          await signInWithRedirect(auth, googleProvider);
          return;
        } catch (redirectErr) {
          setAuthError(formatGoogleAuthError(redirectErr));
          return;
        }
      }

      setAuthError(formatGoogleAuthError(err));
    }
  };

  const switchGoogleAccount = async () => {
    setAuthError(null);
    setAdminUnlocked(true);
    try {
      sessionStorage.setItem(ADMIN_SESSION_KEY, 'true');
    } catch {
      // Ignore
    }
    try {
      await signOut(auth);
    } catch {
      // Ignore signOut failure before prompting new account
    }
    await loginWithGoogle();
  };

  const logout = async () => {
    setAdminUnlocked(false);
    try {
      sessionStorage.removeItem(ADMIN_SESSION_KEY);
    } catch {
      // Ignore
    }
    await signOut(auth);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        isAdmin,
        adminUnlocked,
        authError,
        verifyAdminCredentials,
        loginWithGoogle,
        switchGoogleAccount,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth debe usarse dentro de AuthProvider');
  return ctx;
}
