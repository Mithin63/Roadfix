import React, { createContext, useContext, useState, useEffect } from 'react';
import { User, UserRole, Notification } from '../types';
import { api } from '../services/api';
import { reverseGeocodeCoords, isValidClientCoordinates } from '../utils/geo';

export type LocationPermissionStatus = 'idle' | 'detecting' | 'success' | 'denied' | 'unavailable';

export interface ActiveLocation {
  lat: number | null;
  lng: number | null;
  address: string;
  accuracy?: number;
  timestamp?: number;
  status: LocationPermissionStatus;
  errorMsg: string | null;
  isRealGps: boolean;
  locationSource: 'gps' | 'manual_pin' | 'geocoded_address' | 'unverified';
}

interface AuthContextType {
  user: User | null;
  role: UserRole;
  token: string | null;
  isInitializing: boolean;
  demoUsers: any[];
  switchUser: (userId: string) => Promise<void>;
  login: (email: string, password?: string) => Promise<void>;
  register: (payload: any) => Promise<void>;
  logout: () => void;
  updateUserProfile: (updates: any) => Promise<void>;
  notifications: Notification[];
  unreadNotifCount: number;
  fetchNotifications: () => Promise<void>;
  markNotificationRead: (id: string) => Promise<void>;
  activeLocation: ActiveLocation;
  setActiveLocation: (loc: Partial<ActiveLocation> & { lat: number; lng: number; address: string }) => void;
  detectLocation: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [isInitializing, setIsInitializing] = useState<boolean>(true);
  const [demoUsers, setDemoUsers] = useState<any[]>([]);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [unreadNotifCount, setUnreadNotifCount] = useState(0);

  // Single Source of Truth for Location State (no hardcoded fallback coordinates until real GPS or manual pin)
  const [activeLocation, setActiveLocationState] = useState<ActiveLocation>({
    lat: null,
    lng: null,
    address: 'Detecting live GPS location...',
    status: 'idle',
    errorMsg: null,
    isRealGps: false,
    locationSource: 'unverified'
  });

  const setActiveLocation = (loc: Partial<ActiveLocation> & { lat: number; lng: number; address: string }) => {
    const valid = isValidClientCoordinates(loc.lat, loc.lng);
    setActiveLocationState(prev => ({
      ...prev,
      ...loc,
      lat: valid ? loc.lat : null,
      lng: valid ? loc.lng : null,
      timestamp: loc.timestamp ?? Date.now(),
      status: valid ? (loc.status || 'success') : 'unavailable',
      errorMsg: valid ? (loc.errorMsg !== undefined ? loc.errorMsg : null) : 'Invalid coordinates selected.',
      locationSource: valid ? (loc.locationSource || (loc.isRealGps ? 'gps' : 'manual_pin')) : 'unverified'
    }));
  };

  const detectLocation = async (): Promise<void> => {
    if (!('geolocation' in navigator)) {
      setActiveLocationState(prev => {
        const hasManualPin = prev.locationSource === 'manual_pin' || prev.locationSource === 'geocoded_address';
        return {
          ...prev,
          lat: hasManualPin ? prev.lat : null,
          lng: hasManualPin ? prev.lng : null,
          address: hasManualPin ? prev.address : 'GPS unsupported — pin location manually on map',
          status: 'unavailable',
          errorMsg: 'Geolocation is not supported by your browser. Please select your location manually on the map.',
          isRealGps: false,
          locationSource: hasManualPin ? prev.locationSource : 'unverified'
        };
      });
      return;
    }

    setActiveLocationState(prev => ({
      ...prev,
      status: 'detecting',
      errorMsg: null
    }));

    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          const lat = pos.coords.latitude;
          const lng = pos.coords.longitude;
          const accuracy = pos.coords.accuracy;
          const timestamp = pos.timestamp || Date.now();

          if (!isValidClientCoordinates(lat, lng)) {
            setActiveLocationState(prev => {
              const hasManualPin = prev.locationSource === 'manual_pin' || prev.locationSource === 'geocoded_address';
              return {
                ...prev,
                lat: hasManualPin ? prev.lat : null,
                lng: hasManualPin ? prev.lng : null,
                address: hasManualPin ? prev.address : 'GPS returned invalid coordinates — pin manually on map',
                status: 'unavailable',
                errorMsg: 'GPS returned invalid coordinates. Please select your location manually on the map.',
                isRealGps: false,
                locationSource: hasManualPin ? prev.locationSource : 'unverified'
              };
            });
            resolve();
            return;
          }

          const addressName = await reverseGeocodeCoords(lat, lng);

          setActiveLocationState({
            lat,
            lng,
            address: addressName,
            accuracy,
            timestamp,
            status: 'success',
            errorMsg: null,
            isRealGps: true,
            locationSource: 'gps'
          });
          resolve();
        },
        (err) => {
          console.warn('Geolocation detection error:', err);
          let message = 'Unable to detect your current location. Please enable GPS or pin your location on the map.';
          let status: LocationPermissionStatus = 'unavailable';

          if (err.code === err.PERMISSION_DENIED) {
            message = 'Location permission is required for automatic GPS. Allow permission or select your location manually on the map.';
            status = 'denied';
          } else if (err.code === err.POSITION_UNAVAILABLE) {
            message = 'GPS signal is unavailable. Please select your location manually on the map.';
            status = 'unavailable';
          } else if (err.code === err.TIMEOUT) {
            message = 'Location request timed out. Retry GPS or select your location manually on the map.';
            status = 'unavailable';
          }

          setActiveLocationState(prev => {
            const hasManualPin = prev.locationSource === 'manual_pin' || prev.locationSource === 'geocoded_address';
            return {
              ...prev,
              lat: hasManualPin ? prev.lat : null,
              lng: hasManualPin ? prev.lng : null,
              address: hasManualPin ? prev.address : (status === 'denied' ? 'Location permission denied' : 'GPS location unavailable'),
              status,
              errorMsg: message,
              isRealGps: false,
              locationSource: hasManualPin ? prev.locationSource : 'unverified'
            };
          });
          resolve();
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
      );
    });
  };

  const fetchNotifications = async () => {
    try {
      if (!user) return;
      const res = await api.getNotifications(user.id);
      if (Array.isArray(res.notifications)) {
        setNotifications(res.notifications);
        setUnreadNotifCount(res.unreadCount || 0);
      }
    } catch {
      // Ignore transient polling failures
    }
  };

  const markNotificationRead = async (id: string) => {
    setNotifications(prev => prev.map(n => n.id === id ? { ...n, read: true } : n));
    setUnreadNotifCount(prev => Math.max(0, prev - 1));
    api.markNotificationRead(id).catch(() => {});
  };

  // Switch user (helper for profile updates)
  const switchUser = async (userId: string) => {
    try {
      const res = await api.getMe();
      if (res.user) {
        setUser(res.user);
      }
    } catch (err) {
      console.warn('User refresh:', err);
    }
  };

  const login = async (email: string, password?: string) => {
    const res = await api.login(email, password);
    localStorage.setItem('roadfix_logged_in', 'true');
    localStorage.setItem('roadfix_token', res.token);
    localStorage.setItem('roadfix_user_id', res.user.id);
    localStorage.setItem('roadfix_user_email', res.user.email);
    // Legacy cleanup
    localStorage.removeItem('roadrescue_logged_in');
    localStorage.removeItem('roadrescue_token');
    localStorage.removeItem('roadrescue_user_id');
    localStorage.removeItem('roadrescue_user_email');

    setUser(res.user);
    setToken(res.token);
  };

  const register = async (payload: any) => {
    const res = await api.register(payload);
    localStorage.setItem('roadfix_logged_in', 'true');
    localStorage.setItem('roadfix_token', res.token);
    localStorage.setItem('roadfix_user_id', res.user.id);
    localStorage.setItem('roadfix_user_email', res.user.email);
    // Legacy cleanup
    localStorage.removeItem('roadrescue_logged_in');
    localStorage.removeItem('roadrescue_token');
    localStorage.removeItem('roadrescue_user_id');
    localStorage.removeItem('roadrescue_user_email');

    setUser(res.user);
    setToken(res.token);
  };

  const logout = () => {
    localStorage.removeItem('roadfix_logged_in');
    localStorage.removeItem('roadfix_token');
    localStorage.removeItem('roadfix_user_id');
    localStorage.removeItem('roadfix_user_email');
    localStorage.removeItem('roadrescue_logged_in');
    localStorage.removeItem('roadrescue_token');
    localStorage.removeItem('roadrescue_user_id');
    localStorage.removeItem('roadrescue_user_email');
    setUser(null);
    setToken(null);
    setNotifications([]);
    setUnreadNotifCount(0);
  };

  const updateUserProfile = async (updates: any) => {
    if (!user) return;
    const res = await api.updateProfile({ ...updates, id: user.id });
    if (res.user) {
      setUser(res.user);
      if (typeof res.user.lat === 'number' && typeof res.user.lng === 'number' && isValidClientCoordinates(res.user.lat, res.user.lng) && updates.address) {
        setActiveLocation({
          lat: res.user.lat,
          lng: res.user.lng,
          address: updates.address
        });
      }
    }
  };

  // Initialize
  useEffect(() => {
    const initSession = async () => {
      // Check if user has an active authenticated session
      const isLoggedIn =
        localStorage.getItem('roadfix_logged_in') === 'true' ||
        localStorage.getItem('roadrescue_logged_in') === 'true';
      const storedEmail =
        localStorage.getItem('roadfix_user_email') ||
        localStorage.getItem('roadrescue_user_email');

      const storedToken =
        localStorage.getItem('roadfix_token') ||
        localStorage.getItem('roadrescue_token');

      if (isLoggedIn && storedEmail && storedToken) {
        setToken(storedToken);
        try {
          const res = await api.getMe();
          if (res.user) {
            setUser(res.user);
          }
        } catch (e: any) {
          console.warn('Session restore check warning:', e);
          if (e?.status === 401 || e?.status === 403 || e?.status === 404) {
            logout();
          }
        }
      } else {
        // First-time or logged-out: do not auto-login, show login page!
        setUser(null);
        setToken(null);
      }

      setIsInitializing(false);
      // Auto-detect real physical GPS coordinates on startup
      detectLocation();
    };

    initSession();
  }, []);

  useEffect(() => {
    if (user) {
      fetchNotifications();
      const interval = setInterval(fetchNotifications, 12000);
      return () => clearInterval(interval);
    }
  }, [user]);

  return (
    <AuthContext.Provider
      value={{
        user,
        role: user?.role || 'customer',
        token,
        isInitializing,
        demoUsers,
        switchUser,
        login,
        register,
        logout,
        updateUserProfile,
        notifications,
        unreadNotifCount,
        fetchNotifications,
        markNotificationRead,
        activeLocation,
        setActiveLocation,
        detectLocation
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
