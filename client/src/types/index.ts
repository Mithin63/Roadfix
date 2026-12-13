export type UserRole = 'customer' | 'mechanic' | 'admin';

export interface User {
  id: string;
  email: string;
  name: string;
  phone: string;
  role: UserRole;
  avatar: string;
  address?: string;
  lat?: number;
  lng?: number;
  createdAt: string;
  isBlocked: boolean;
  profile?: MechanicProfile;
}

export interface MechanicProfile {
  userId: string;
  workshopName: string;
  experienceYears: number;
  rating: number;
  reviewCount: number;
  isVerified: boolean;
  verificationDocs: {
    idProof: string;
    drivingLicense: string;
    workshopReg?: string;
    status: 'pending' | 'verified' | 'rejected';
  };
  skills: string[];
  supportedVehicleTypes: string[];
  equipment: string[];
  isOnline: boolean;
  serviceRadiusKm: number;
  hourlyRate: number;
  baseServiceFee: number;
  currentLat?: number;
  currentLng?: number;
  lastLocationUpdatedAt?: string;
  locationAccuracyMeters?: number;
  gpsStatus?: 'live' | 'stale' | 'disconnected';
  totalRepairs: number;
  todayEarnings: number;
  totalEarnings: number;
  address: string;
}

export type VehicleCategory = 'bike' | 'scooter' | 'car' | 'suv' | 'auto' | 'van' | 'other';
export type FuelCategory = 'petrol' | 'diesel' | 'electric' | 'cng' | 'hybrid';

export interface Vehicle {
  id: string;
  customerId: string;
  type: VehicleCategory;
  make: string;
  model: string;
  year: number;
  regNo: string;
  fuelType: FuelCategory;
  color: string;
  lastServiceDate?: string;
  odometerKm?: number;
}

export type BreakdownProblem =
  | 'vehicle_wont_start'
  | 'flat_tyre'
  | 'battery_dead'
  | 'engine_problem'
  | 'brake_problem'
  | 'overheating'
  | 'fuel_problem'
  | 'electrical_problem'
  | 'accident_damage'
  | 'key_lock_problem'
  | 'towing'
  | 'other';

export interface AIDiagnosis {
  id: string;
  problemType: BreakdownProblem;
  problemTypes?: BreakdownProblem[];
  problemTitle: string;
  possibleCauses: string[];
  severity: 'low' | 'medium' | 'high' | 'critical';
  recommendedService: string;
  requiredEquipment: string[];
  estimatedCost: {
    baseService: number;
    travel: number;
    labour: number;
    parts: number;
    totalMin: number;
    totalMax: number;
  };
  estimatedTimeMinutes: number;
  safeChecks: string[];
  safetyWarning?: string;
  disclaimer: string;
  imageAnalysisResult?: {
    identifiedDamage: string;
    confidence: number;
    tags: string[];
  };
}

export type BookingStatus =
  | 'requested'
  | 'accepted'
  | 'en_route'
  | 'preparing_equipment'
  | 'travelling'
  | 'arrived'
  | 'diagnosis_started'
  | 'in_progress'
  | 'repair_in_progress'
  | 'completed'
  | 'repair_completed'
  | 'payment_completed'
  | 'cancelled';

export interface SparePart {
  name: string;
  quantity: number;
  price: number;
}

export interface AdditionalCharge {
  id: string;
  description: string;
  amount: number;
  approvedByCustomer: boolean;
  requestedAt: string;
}

export interface BookingPricing {
  baseService: number;
  travelCharge: number;
  labour: number;
  parts: number;
  additionalCharges: number;
  total: number;
  isFinal: boolean;
}

export interface BookingTimelineItem {
  status: BookingStatus;
  timestamp: string;
  note?: string;
  updatedBy?: string;
  actorRole?: UserRole | 'system';
}

export interface EquipmentChecklistItem {
  name: string;
  confirmed: boolean;
  availableInInventory: boolean;
  confirmedAt?: string;
}

export interface Booking {
  id: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  mechanicId: string;
  mechanicName?: string;
  mechanicPhone?: string;
  mechanicAvatar?: string;
  vehicleId: string;
  vehicleInfo: {
    type: VehicleCategory;
    make: string;
    model: string;
    regNo: string;
    fuelType: FuelCategory;
  };
  problemType: BreakdownProblem;
  problemTypes?: BreakdownProblem[];
  problemDescription: string;
  voiceNoteUrl?: string;
  mediaUrls: string[];
  customerLat: number;
  customerLng: number;
  customerAddress: string;
  locationAccuracyMeters?: number;
  locationSource?: 'gps' | 'manual_pin' | 'geocoded_address';
  locationUpdatedAt?: string;
  mechanicLat?: number;
  mechanicLng?: number;
  mechanicLocationUpdatedAt?: string;
  mechanicGpsStatus?: 'live' | 'stale' | 'disconnected';
  status: BookingStatus;
  timeline: BookingTimelineItem[];
  aiDiagnosis: AIDiagnosis;
  mechanicDiagnosisNotes?: string;
  workPerformed?: string;
  spareParts: SparePart[];
  additionalCharges: AdditionalCharge[];
  pricing: BookingPricing;
  etaMinutes: number;
  distanceKm: number;
  straightLineDistanceKm?: number;
  roadDistanceKm?: number;
  distanceSource?: 'routing_service' | 'haversine_estimate';
  etaSource?: 'routing_service' | 'haversine_estimate';
  routeGeometry?: Array<[number, number]>;
  equipmentChecklist?: EquipmentChecklistItem[];
  equipmentConfirmed?: boolean;
  equipmentConfirmedAt?: string;
  missingEquipment?: string[];
  createdAt: string;
  updatedAt?: string;
  completedAt?: string;
}

export interface Payment {
  id: string;
  bookingId: string;
  customerId: string;
  mechanicId: string;
  amount: number;
  method: 'upi' | 'card' | 'wallet' | 'cash';
  upiId?: string;
  cardLast4?: string;
  transactionRef: string;
  status: 'pending' | 'success' | 'failed';
  paidAt: string;
}

export interface Invoice {
  invoiceNumber: string;
  bookingId: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  mechanicId: string;
  mechanicName: string;
  mechanicWorkshop: string;
  vehicleInfo: string;
  serviceDate: string;
  breakdownSummary: string;
  items: { description: string; amount: number }[];
  subtotal: number;
  tax: number;
  total: number;
  paymentMethod: string;
  paymentStatus: 'paid' | 'unpaid';
  paidAt?: string;
}

export interface Review {
  id: string;
  bookingId: string;
  customerId: string;
  customerName: string;
  customerAvatar: string;
  mechanicId: string;
  overallRating: number;
  responseTimeRating: number;
  professionalismRating: number;
  repairQualityRating: number;
  pricingTransparencyRating: number;
  comment: string;
  createdAt: string;
}

export type ComplaintCategory =
  | 'overcharging'
  | 'delay'
  | 'bad_behaviour'
  | 'poor_repair'
  | 'safety_concern'
  | 'other';

export interface Complaint {
  id: string;
  bookingId: string;
  customerId: string;
  customerName: string;
  mechanicId: string;
  mechanicName: string;
  category?: ComplaintCategory;
  issueType?: ComplaintCategory;
  reason?: string;
  description: string;
  status: 'open' | 'investigating' | 'resolved' | 'dismissed';
  createdAt: string;
  updatedAt?: string;
  resolvedAt?: string;
  resolutionNote?: string;
}

export interface Notification {
  id: string;
  userId: string;
  title: string;
  message: string;
  type: 'info' | 'success' | 'warning' | 'emergency';
  bookingId?: string;
  read: boolean;
  createdAt: string;
}

export interface ChatMessage {
  id: string;
  bookingId: string;
  senderId: string;
  senderRole: 'customer' | 'mechanic' | 'system';
  text: string;
  imageUrl?: string;
  timestamp: string;
}

export interface MaintenanceRecord {
  id: string;
  customerId: string;
  vehicleId: string;
  vehicleName?: string;
  serviceType: string;
  date: string;
  odometerKm: number;
  cost: number;
  notes: string;
  reminderMonths: number;
  nextDueKm?: number;
  nextDueDate?: string;
}

export interface EmergencyContact {
  id: string;
  customerId: string;
  name: string;
  phone: string;
  relationship: string;
}

export interface MechanicMatchResult {
  mechanicId: string;
  name: string;
  phone?: string;
  avatar: string;
  workshopName: string;
  experienceYears: number;
  rating: number;
  reviewCount: number;
  isVerified: boolean;
  distanceKm: number;
  straightLineDistanceKm?: number;
  roadDistanceKm?: number;
  distanceSource?: 'routing_service' | 'haversine_estimate';
  etaMinutes: number;
  etaSource?: 'routing_service' | 'haversine_estimate';
  baseServiceFee: number;
  hourlyRate: number;
  matchingScore: number;
  knnDistance?: number;
  skills: string[];
  equipment: string[];
  supportedVehicleTypes: string[];
  matchedEquipment: string[];
  missingEquipment?: string[];
  matchedSkills: string[];
  isBusy?: boolean;
  isWithinRadius?: boolean;
  supportsVehicle?: boolean;
  gpsStatus?: 'live' | 'stale' | 'disconnected';
  lastLocationUpdatedAt?: string;
  isFallback?: boolean;
  fallbackReason?: string;
}
