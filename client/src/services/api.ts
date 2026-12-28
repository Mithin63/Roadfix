import {
  User,
  Vehicle,
  Booking,
  BookingStatus,
  SparePart,
  AIDiagnosis,
  Review,
  Complaint,
  Notification,
  ChatMessage,
  MaintenanceRecord,
  EmergencyContact,
  MechanicMatchResult,
  Invoice
} from '../types';

const rawApiUrl = import.meta.env.VITE_API_URL || '';
const API_BASE = rawApiUrl
  ? (rawApiUrl.endsWith('/api') ? rawApiUrl : `${rawApiUrl.replace(/\/+$/, '')}/api`)
  : '/api';

async function fetchJson<T>(url: string, options: RequestInit = {}): Promise<T> {
  const token = localStorage.getItem('roadfix_token') || localStorage.getItem('roadrescue_token');

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> || {})
  };

  if (token) headers['Authorization'] = `Bearer ${token}`;

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('You appear to be offline. Please check your internet connection and retry.');
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${url}`, {
      ...options,
      headers
    });
  } catch {
    throw new Error('Could not reach Roadfix server. Please verify your internet connection or server availability.');
  }

  const text = await res.text();
  let data: any = {};
  if (text && text.trim()) {
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error(`Server returned non-JSON response (${res.status} ${res.statusText}).`);
    }
  }

  if (!res.ok || data.success === false) {
    const err: any = new Error(data.message || `Request failed with status ${res.status}`);
    err.status = res.status;
    throw err;
  }

  return data;
}

export const api = {
  // Auth
  getDemoUsers: () => fetchJson<{ success: boolean; demoUsers: any[] }>('/auth/demo-users'),
  login: (email: string, password?: string) =>
    fetchJson<{ success: boolean; token: string; user: User }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password })
    }),
  register: (payload: any) =>
    fetchJson<{ success: boolean; token: string; user: User }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),
  getMe: () => fetchJson<{ success: boolean; user: User }>('/auth/me'),
  getRegisteredUsers: () =>
    fetchJson<{
      success: boolean;
      totalRegistered: number;
      serverEngine: string;
      registrations: any[];
    }>('/auth/registered-users'),
  getHealth: () => fetchJson<{
    status: string;
    database: string;
    mongoConnected: boolean;
    persistenceMode: string;
    warning?: string | null;
  }>('/health'),
  resetPassword: (email: string, newPassword: string, phone?: string) =>
    fetchJson<{ success: boolean; message: string }>('/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({ email, newPassword, phone })
    }),
  updateProfile: (payload: any) =>
    fetchJson<{ success: boolean; message: string; user: User }>('/auth/profile', {
      method: 'PUT',
      body: JSON.stringify(payload)
    }),

  // Vehicles
  getVehicles: (customerId?: string) =>
    fetchJson<{ success: boolean; vehicles: Vehicle[] }>(`/vehicles${customerId ? `?customerId=${customerId}` : ''}`),
  addVehicle: (vehicle: Partial<Vehicle>) =>
    fetchJson<{ success: boolean; vehicle: Vehicle }>('/vehicles', {
      method: 'POST',
      body: JSON.stringify(vehicle)
    }),
  deleteVehicle: (id: string) =>
    fetchJson<{ success: boolean; message: string }>(`/vehicles/${id}`, {
      method: 'DELETE'
    }),
  updateVehicle: (id: string, updates: Partial<Vehicle>) =>
    fetchJson<{ success: boolean; vehicle: Vehicle }>(`/vehicles/${id}`, {
      method: 'PUT',
      body: JSON.stringify(updates)
    }),

  // Mechanics
  getMechanics: (params?: { isOnline?: boolean; isVerified?: boolean; vehicleType?: string; customerLat?: number; customerLng?: number }) => {
    const q = new URLSearchParams();
    if (params?.isOnline) q.append('isOnline', 'true');
    if (params?.isVerified) q.append('isVerified', 'true');
    if (params?.vehicleType) q.append('vehicleType', params.vehicleType);
    if (params?.customerLat !== undefined && params?.customerLng !== undefined) {
      q.append('customerLat', String(params.customerLat));
      q.append('customerLng', String(params.customerLng));
    }
    return fetchJson<{ success: boolean; mechanics: any[] }>(`/mechanics?${q.toString()}`);
  },
  getMechanic: (id: string) => fetchJson<{ success: boolean; mechanic: any }>(`/mechanics/${id}`),
  matchMechanics: (payload: {
    customerLat: number;
    customerLng: number;
    vehicleType: string;
    problemType?: string;
    problemTypes?: string[];
    requiredEquipment: string[];
    maxRadiusKm?: number;
  }) =>
    fetchJson<{
      success: boolean;
      matches: MechanicMatchResult[];
      fallbackApplied?: boolean;
      fallbackReason?: string;
      suggestions?: string[];
      counts?: {
        totalMechanics: number;
        onlineMechanics: number;
        verifiedOnlineMechanics?: number;
        offlineMechanics?: number;
        unverifiedMechanics?: number;
        busyMechanics: number;
        missingGpsMechanics?: number;
        outsideRadiusMechanics?: number;
        incompatibleMechanics?: number;
        suitableMechanics: number;
        nearestCandidateKm?: number | null;
      };
    }>('/mechanics/match', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),
  updateMechanicStatus: (
    id: string,
    isOnline?: boolean,
    currentLat?: number,
    currentLng?: number,
    accuracy?: number,
    gpsDisconnected?: boolean
  ) =>
    fetchJson<{ success: boolean; profile: any }>(`/mechanics/${id}/status`, {
      method: 'PUT',
      body: JSON.stringify({
        ...(typeof isOnline === 'boolean' ? { isOnline } : {}),
        currentLat,
        currentLng,
        accuracy,
        gpsDisconnected
      })
    }),
  updateMechanicProfile: (id: string, updates: any) =>
    fetchJson<{ success: boolean; profile: any }>(`/mechanics/${id}/profile`, {
      method: 'PUT',
      body: JSON.stringify(updates)
    }),

  // Bookings
  getBookings: (params?: { customerId?: string; mechanicId?: string; status?: string }) => {
    const q = new URLSearchParams();
    if (params?.customerId) q.append('customerId', params.customerId);
    if (params?.mechanicId) q.append('mechanicId', params.mechanicId);
    if (params?.status) q.append('status', params.status);
    return fetchJson<{ success: boolean; bookings: Booking[] }>(`/bookings?${q.toString()}`);
  },
  getBooking: (id: string) =>
    fetchJson<{ success: boolean; booking: Booking; chat: ChatMessage[]; invoice?: Invoice }>(`/bookings/${id}`),
  createBooking: (payload: any) =>
    fetchJson<{ success: boolean; booking: Booking }>('/bookings', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),
  updateBookingStatus: (
    id: string,
    status: BookingStatus,
    note?: string,
    mechanicLat?: number,
    mechanicLng?: number,
    confirmedEquipment?: string[]
  ) =>
    fetchJson<{ success: boolean; booking: Booking }>(`/bookings/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status, note, mechanicLat, mechanicLng, confirmedEquipment })
    }),
  confirmBookingEquipment: (bookingId: string, confirmedItems: string[], acknowledgeMissing: boolean = false) =>
    fetchJson<{ success: boolean; booking: Booking }>(`/bookings/${bookingId}/confirm-equipment`, {
      method: 'POST',
      body: JSON.stringify({ confirmedItems, acknowledgeMissing })
    }),
  addSparePart: (bookingId: string, part: SparePart) =>
    fetchJson<{ success: boolean; booking: Booking }>(`/bookings/${bookingId}/spare-parts`, {
      method: 'POST',
      body: JSON.stringify(part)
    }),
  requestAdditionalCharge: (bookingId: string, description: string, amount: number) =>
    fetchJson<{ success: boolean; booking: Booking; charge: any }>(`/bookings/${bookingId}/additional-charge`, {
      method: 'POST',
      body: JSON.stringify({ description, amount })
    }),
  approveAdditionalCharge: (bookingId: string, chargeId: string, approved: boolean) =>
    fetchJson<{ success: boolean; booking: Booking }>(`/bookings/${bookingId}/approve-charge`, {
      method: 'POST',
      body: JSON.stringify({ chargeId, approved })
    }),
  updatePricing: (bookingId: string, pricingUpdates: any) =>
    fetchJson<{ success: boolean; booking: Booking }>(`/bookings/${bookingId}/pricing`, {
      method: 'PATCH',
      body: JSON.stringify(pricingUpdates)
    }),

  // AI
  diagnose: (payload: {
    problemType?: string;
    problemTypes?: string[];
    description: string;
    vehicleType: string;
    vehicleMake?: string;
    vehicleModel?: string;
    imageDataUri?: string;
  }) =>
    fetchJson<{ success: boolean; diagnosis: AIDiagnosis }>('/ai/diagnose', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),
  imageAnalysis: (imageDataUri: string, problemHint?: string) =>
    fetchJson<{ success: boolean; analysis: any }>('/ai/image-analysis', {
      method: 'POST',
      body: JSON.stringify({ imageDataUri, problemHint })
    }),
  askAssistant: (query: string) =>
    fetchJson<{ success: boolean; response: any }>('/ai/assistant', {
      method: 'POST',
      body: JSON.stringify({ query })
    }),

  // Payments
  getPaymentQuote: (bookingId: string) =>
    fetchJson<{ success: boolean; bookingId: string; subtotal: number; tax: number; total: number }>(`/payments/quote/${bookingId}`),
  processPayment: (payload: {
    bookingId: string;
    customerId: string;
    amount: number;
    method: 'upi' | 'card' | 'wallet' | 'cash';
    upiId?: string;
    cardLast4?: string;
  }) =>
    fetchJson<{ success: boolean; payment: any; invoice: Invoice }>('/payments/process', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),
  getInvoice: (bookingId: string) =>
    fetchJson<{ success: boolean; invoice: Invoice }>(`/payments/invoice/${bookingId}`),

  // Reviews
  getReviews: (mechanicId?: string) =>
    fetchJson<{ success: boolean; reviews: Review[] }>(`/reviews${mechanicId ? `?mechanicId=${mechanicId}` : ''}`),
  addReview: (review: Partial<Review>) =>
    fetchJson<{ success: boolean; review: Review }>('/reviews', {
      method: 'POST',
      body: JSON.stringify(review)
    }),

  // Chat
  getChat: (bookingId: string) =>
    fetchJson<{ success: boolean; messages: ChatMessage[] }>(`/chat/${bookingId}`),
  sendMessage: (bookingId: string, senderId: string, senderRole: string, text: string) =>
    fetchJson<{ success: boolean; message: ChatMessage }>(`/chat/${bookingId}`, {
      method: 'POST',
      body: JSON.stringify({ senderId, senderRole, text })
    }),

  // Maintenance
  getMaintenance: (customerId?: string) =>
    fetchJson<{ success: boolean; records: MaintenanceRecord[]; reminders: any[] }>(
      `/maintenance${customerId ? `?customerId=${customerId}` : ''}`
    ),
  addMaintenanceRecord: (payload: any) =>
    fetchJson<{ success: boolean; record: MaintenanceRecord }>('/maintenance', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  // SOS
  getEmergencyContacts: (customerId?: string) =>
    fetchJson<{ success: boolean; contacts: EmergencyContact[] }>(
      `/sos/contacts${customerId ? `?customerId=${customerId}` : ''}`
    ),
  addEmergencyContact: (payload: { customerId: string; name: string; phone: string; relationship: string }) =>
    fetchJson<{ success: boolean; contact: EmergencyContact }>('/sos/contacts', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),
  deleteEmergencyContact: (id: string) =>
    fetchJson<{ success: boolean; message: string }>(`/sos/contacts/${id}`, {
      method: 'DELETE'
    }),
  triggerSOS: (payload: { customerId: string; lat: number; lng: number; address: string }) =>
    fetchJson<{ success: boolean; sos: any }>('/sos/trigger', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  // Admin
  getAdminStats: () => fetchJson<{ success: boolean; stats: any }>('/admin/stats'),
  getAdminUsers: () => fetchJson<{ success: boolean; users: User[] }>('/admin/users'),
  blockUser: (id: string, isBlocked: boolean) =>
    fetchJson<{ success: boolean; user: User }>(`/admin/users/${id}/block`, {
      method: 'PATCH',
      body: JSON.stringify({ isBlocked })
    }),
  verifyMechanic: (id: string, isVerified: boolean) =>
    fetchJson<{ success: boolean; profile: any }>(`/admin/mechanics/${id}/verify`, {
      method: 'PATCH',
      body: JSON.stringify({ isVerified })
    }),
  getComplaints: () => fetchJson<{ success: boolean; complaints: Complaint[] }>('/admin/complaints'),
  updateComplaint: (id: string, status: string, resolutionNote?: string) =>
    fetchJson<{ success: boolean; complaint: Complaint }>(`/admin/complaints/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status, resolutionNote })
    }),
  getPricingCatalog: () => fetchJson<{ success: boolean; catalog: any[] }>('/admin/pricing-catalog'),
  updatePricingCatalog: (id: string, updates: any) =>
    fetchJson<{ success: boolean; item: any }>(`/admin/pricing-catalog/${id}`, {
      method: 'PUT',
      body: JSON.stringify(updates)
    }),

  // Complaints
  getMyComplaints: () =>
    fetchJson<{ success: boolean; complaints: Complaint[] }>('/complaints'),
  submitComplaint: (payload: {
    bookingId: string;
    category: string;
    description: string;
    reason?: string;
  }) =>
    fetchJson<{ success: boolean; complaint: Complaint }>('/complaints', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  // Notifications
  getNotifications: (userId?: string) =>
    fetchJson<{ success: boolean; notifications: Notification[]; unreadCount: number }>(
      `/notifications${userId ? `?userId=${userId}` : ''}`
    ),
  markNotificationRead: (id: string) =>
    fetchJson<{ success: boolean; updated: boolean }>(`/notifications/${id}/read`, {
      method: 'PATCH'
    })
};
