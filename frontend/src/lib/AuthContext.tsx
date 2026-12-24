// src/lib/AuthContext.tsx
import { dropPush, syncPush } from '../pwa/push';
import { createContext, useContext, useState, useEffect, useRef, ReactNode } from 'react';
import { api, ApiError, getToken, setToken, removeToken, getUser, setUser, removeUser, User, GoogleProfile } from './api';

/** La organización de la cuenta (ONG o empresa): su nombre y su logo, no los de la persona que se registró. */
export interface Account { name: string; avatar: string | null }

type MeProfile = Awaited<ReturnType<typeof api.auth.me>>['profile'];

// De `profile` de /auth/me (ngos o empresas: `nombre` y `foto_perfil`). Un voluntario no tiene organización: su foto
// es users.avatar (la copia de voluntarios.foto_perfil no se actualiza, F2).
function accountOf(u: User, profile: MeProfile): Account | null {
  if (u.role === 'volunteer' || !profile?.nombre) return null;
  return { name: profile.nombre, avatar: profile.foto_perfil ?? null };
}

interface Ctx {
  loading: boolean;
  /** Se está verificando la sesión guardada: hasta que conteste la API, `user` es el que quedó guardado. */
  initializing: boolean;
  showAuthModal: boolean;
  authModalIntent: string;
  authModalTab: 'login' | 'register';
  setAuthModalTab(tab: 'login' | 'register'): void;
  openAuthModal(intent?: string, defaultTab?: 'login' | 'register'): void;
  closeAuthModal(): void;
  login(email: string, password: string): Promise<User>;
  register(name: string, email: string, password: string, role: string): Promise<User>;
  /** §314: con cuenta → { user } y la sesión iniciada; sin cuenta → { profile } para la pantalla de rol. */
  googleLogin(credential: string): Promise<{ user: User } | { profile: GoogleProfile }>;
  googleRegister(credential: string, role: string, name: string): Promise<User>;
  logout(): void;
  /** Reemplaza el usuario de la sesión (p. ej. después de cambiar la foto), en memoria y en localStorage. */
  updateUser(u: User): void;
  /** §358: cambia el token de la sesión (en memoria y en localStorage) sin tocar el usuario. Lo usa el cambio de
   *  contraseña: el backend cierra las demás sesiones y manda uno nuevo para seguir con esta. */
  replaceToken(t: string): void;
  token: string | null;
  user: User | null;
  /** §317: el mail está en ADMIN_EMAILS (is_admin de /auth/me). Solo muestra el panel; la API lo vuelve a controlar. */
  isAdmin: boolean;
  /** §335: la organización de una ONG o una empresa, para el avatar de la cuenta en las barras. `null` para un
   *  voluntario, y hasta que responde /auth/me (o si falla): ahí las barras usan `user`. */
  account: Account | null;
}

const AuthContext = createContext<Ctx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  // Con un token guardado se arranca con el usuario guardado, sin esperar a /auth/me: con la API despertándose tarda casi
  // un minuto, y las pantallas pedían iniciar sesión con la sesión iniciada. Si el token ya no vale, se cierra al contestar.
  const [user, setU] = useState<User | null>(() => (getToken() ? getUser() : null));
  const [token, setT] = useState<string | null>(getToken());
  const [loading, setLoading] = useState(false);
  // True while we're verifying an existing token on startup
  const [initializing, setInitializing] = useState(!!getToken());
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [authModalIntent, setAuthModalIntent] = useState('');
  const [authModalTab, setAuthModalTab] = useState<'login' | 'register'>('login');
  const [isAdmin, setIsAdmin] = useState(false);
  const [account, setAccount] = useState<Account | null>(null);
  // Cada sesión tiene su número: una respuesta de /auth/me que llega después de cerrar la sesión (o de otra) no cuenta.
  const session = useRef(0);

  useEffect(() => {
    const savedToken = getToken();
    if (savedToken) {
      const mine = session.current;   // mientras tanto pudo salir, o entrar con otra cuenta
      api.auth.me()
        .then(({ user: u, profile, is_admin }) => {
          if (session.current !== mine) return;
          // Si no cambió nada queda el mismo objeto: las pantallas piden sus datos cuando cambia `user`.
          setU(prev => (JSON.stringify(prev) === JSON.stringify(u) ? prev : u));
          setUser(u); setIsAdmin(is_admin === true); setAccount(accountOf(u, profile)); void syncPush();
        })
        .catch((err) => {
          if (session.current !== mine) return;
          // Solo se cierra la sesión si de verdad no vale: token inválido/vencido (401) o usuario que ya no
          // existe (404). Antes se cerraba ante CUALQUIER error: con Render "dormido" (502), sin red o con
          // un 500, el usuario perdía la sesión (REVISION F4). En esos casos se sigue con el usuario guardado.
          if (err instanceof ApiError && (err.status === 401 || err.status === 404)) {
            removeToken(); removeUser(); setT(null); setU(null);
            void dropPush();   // §365: sin sesión, sin push
          }
        })
        .finally(() => setInitializing(false));
    } else {
      // No token — nothing to verify, resolve immediately
      setInitializing(false);
    }
  }, []);

  // Otra pestaña del mismo navegador cambió la sesión guardada. Si entró con otra cuenta, el token de los pedidos ya es de esa:
  // esta seguiría mostrando la de antes y guardando en la otra, así que se vuelve a cargar. Con la misma alcanza con el token
  // nuevo. Si la cerró no se toca nada: el pedido que sigue pide ingresar, y lo que se estaba escribiendo queda.
  const shownId = user?.id;
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (!e.newValue) return;
      if (e.key === 'v_token') setT(e.newValue);
      if (e.key === 'v_user' && getUser()?.id !== shownId) window.location.reload();   // setUser va después de setToken
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [shownId]);

  const openAuthModal = (intent = '', defaultTab?: 'login' | 'register') => {
    setAuthModalIntent(intent);
    if (defaultTab) {
      setAuthModalTab(defaultTab);
    } else {
      const lower = intent.toLowerCase();
      if (lower.includes('gratis') || lower.includes('cuenta') || lower.includes('regist') || lower.includes('unirme')) {
        setAuthModalTab('register');
      } else {
        setAuthModalTab('login');
      }
    }
    setShowAuthModal(true);
  };
  const closeAuthModal = () => setShowAuthModal(false);

  // Deja la sesión iniciada (login, registro y Google). El login no trae `is_admin` (§317) ni la organización (§335):
  // se preguntan a /auth/me aparte, sin esperar; si falla, quedan en false y null (se pierde el link al panel y las
  // barras muestran las iniciales del usuario hasta recargar).
  const startSession = (t: string, u: User) => {
    setToken(t); setUser(u); setT(t); setU(u);
    setShowAuthModal(false);
    setIsAdmin(false);
    setAccount(null);
    void syncPush();   // §365
    const mine = ++session.current;
    api.auth.me()
      .then(({ profile, is_admin }) => {
        if (session.current !== mine) return;
        setIsAdmin(is_admin === true);
        setAccount(accountOf(u, profile));
      })
      .catch(() => {});
  };

  const login = async (email: string, password: string) => {
    setLoading(true);
    try {
      const { token: t, user: u } = await api.auth.login({ email, password });
      startSession(t, u);
      return u;
    } finally { setLoading(false); }
  };

  const register = async (name: string, email: string, password: string, role: string) => {
    setLoading(true);
    try {
      const { token: t, user: u } = await api.auth.register({ name, email, password, role });
      startSession(t, u);
      return u;
    } finally { setLoading(false); }
  };

  // §314: "Continuar con Google". Si la cuenta existe, deja la sesión igual que login; si no, devuelve el perfil de
  // Google para la pantalla de rol (el modal sigue abierto).
  const googleLogin = async (credential: string): Promise<{ user: User } | { profile: GoogleProfile }> => {
    setLoading(true);
    try {
      const r = await api.auth.google({ credential });
      if ('needs_registration' in r) return { profile: r.profile };
      startSession(r.token, r.user);
      return { user: r.user };
    } finally { setLoading(false); }
  };
  const googleRegister = async (credential: string, role: string, name: string) => {
    setLoading(true);
    try {
      const { token: t, user: u } = await api.auth.googleRegister({ credential, role, name });
      startSession(t, u);
      return u;
    } finally { setLoading(false); }
  };

  const logout = () => { void dropPush(); removeToken(); removeUser(); setT(null); setU(null); setIsAdmin(false); setAccount(null); session.current++; };
  // La foto nueva es también el logo: PUT /auth/me/photo guarda la misma URL en users.avatar y en foto_perfil (§162).
  const updateUser = (u: User) => {
    setUser(u); setU(u);
    setAccount((a) => (a ? { ...a, avatar: u.avatar ?? null } : a));
  };

  // El backend sacó los dispositivos con push al cerrar las sesiones: este se vuelve a anotar (§365).
  const replaceToken = (t: string) => { setToken(t); setT(t); void syncPush(); };

  return (
    <AuthContext.Provider value={{ user, token, loading, initializing, showAuthModal, authModalIntent, authModalTab, setAuthModalTab, openAuthModal, closeAuthModal, login, register, googleLogin, googleRegister, logout, updateUser, replaceToken, isAdmin, account }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth outside AuthProvider');
  return ctx;
}
