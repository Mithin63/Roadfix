import mongoose, { Schema } from 'mongoose';
import { BreakdownProblem, BookingStatus } from '../types';

export interface IBooking {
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
    type: string;
    make: string;
    model: string;
    regNo: string;
    fuelType: string;
  };
  problemType: BreakdownProblem;
  problemTypes?: BreakdownProblem[];
  problemDescription: string;
  voiceNoteUrl?: string;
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
  timeline: Array<{
    status: BookingStatus;
    timestamp: string;
    note?: string;
    updatedBy?: string;
    actorRole?: string;
  }>;
  etaMinutes: number;
  distanceKm: number;
  straightLineDistanceKm?: number;
  roadDistanceKm?: number;
  distanceSource?: 'routing_service' | 'haversine_estimate';
  etaSource?: 'routing_service' | 'haversine_estimate';
  routeGeometry?: Array<[number, number]>;
  equipmentChecklist?: Array<{
    name: string;
    confirmed: boolean;
    availableInInventory: boolean;
    confirmedAt?: string;
  }>;
  equipmentConfirmed?: boolean;
  equipmentConfirmedAt?: string;
  missingEquipment?: string[];
  pricing: {
    baseService: number;
    travelCharge: number;
    labour: number;
    parts: number;
    additionalCharges: number;
    total: number;
    isFinal: boolean;
  };
  spareParts: Array<{
    name: string;
    quantity: number;
    price: number;
  }>;
  additionalCharges: Array<{
    id: string;
    description: string;
    amount: number;
    approvedByCustomer: boolean;
    requestedAt: string;
  }>;
  mediaUrls: string[];
  aiDiagnosis?: any;
  workPerformed?: string;
  mechanicDiagnosisNotes?: string;
  createdAt: string;
  completedAt?: string;
}

const BookingSchema = new Schema<IBooking>(
  {
    id: { type: String, required: true, unique: true, index: true },
    customerId: { type: String, required: true, index: true },
    customerName: { type: String, required: true },
    customerPhone: { type: String, required: true },
    mechanicId: { type: String, required: true, index: true },
    mechanicName: { type: String },
    mechanicPhone: { type: String },
    mechanicAvatar: { type: String },
    vehicleId: { type: String, required: true },
    vehicleInfo: {
      type: { type: String, default: 'car' },
      make: { type: String, required: true },
      model: { type: String, required: true },
      regNo: { type: String, required: true },
      fuelType: { type: String, default: 'petrol' }
    },
    problemType: { type: String, required: true },
    problemTypes: [{ type: String }],
    problemDescription: { type: String, required: true },
    voiceNoteUrl: { type: String },
    customerLat: { type: Number, required: true },
    customerLng: { type: Number, required: true },
    customerAddress: { type: String, required: true },
    locationAccuracyMeters: { type: Number },
    locationSource: { type: String, enum: ['gps', 'manual_pin', 'geocoded_address'] },
    locationUpdatedAt: { type: String },
    mechanicLat: { type: Number },
    mechanicLng: { type: Number },
    mechanicLocationUpdatedAt: { type: String },
    mechanicGpsStatus: { type: String, enum: ['live', 'stale', 'disconnected'] },
    status: {
      type: String,
      enum: [
        'requested',
        'accepted',
        'en_route',
        'preparing_equipment',
        'travelling',
        'arrived',
        'diagnosis_started',
        'in_progress',
        'repair_in_progress',
        'completed',
        'repair_completed',
        'payment_completed',
        'cancelled'
      ],
      default: 'requested'
    },
    timeline: [
      {
        status: { type: String },
        timestamp: { type: String },
        note: { type: String },
        updatedBy: { type: String },
        actorRole: { type: String }
      }
    ],
    etaMinutes: { type: Number, default: 15 },
    distanceKm: { type: Number, default: 3.5 },
    straightLineDistanceKm: { type: Number },
    roadDistanceKm: { type: Number },
    distanceSource: { type: String, enum: ['routing_service', 'haversine_estimate'] },
    etaSource: { type: String, enum: ['routing_service', 'haversine_estimate'] },
    routeGeometry: [[{ type: Number }]],
    equipmentChecklist: [
      {
        name: { type: String },
        confirmed: { type: Boolean, default: false },
        availableInInventory: { type: Boolean, default: false },
        confirmedAt: { type: String }
      }
    ],
    equipmentConfirmed: { type: Boolean, default: false },
    equipmentConfirmedAt: { type: String },
    missingEquipment: [{ type: String }],
    pricing: {
      baseService: { type: Number, default: 299 },
      travelCharge: { type: Number, default: 150 },
      labour: { type: Number, default: 350 },
      parts: { type: Number, default: 0 },
      additionalCharges: { type: Number, default: 0 },
      total: { type: Number, default: 799 },
      isFinal: { type: Boolean, default: false }
    },
    spareParts: [
      {
        name: { type: String },
        quantity: { type: Number, default: 1 },
        price: { type: Number, default: 0 }
      }
    ],
    additionalCharges: [
      {
        id: { type: String },
        description: { type: String },
        amount: { type: Number },
        approvedByCustomer: { type: Boolean, default: false },
        requestedAt: { type: String }
      }
    ],
    mediaUrls: [{ type: String }],
    aiDiagnosis: { type: Schema.Types.Mixed },
    workPerformed: { type: String },
    mechanicDiagnosisNotes: { type: String },
    createdAt: { type: String, default: () => new Date().toISOString() },
    completedAt: { type: String }
  },
  {
    timestamps: true,
    toJSON: {
      virtuals: true,
      transform: (_doc, ret: any) => {
        delete ret._id;
        delete ret.__v;
        return ret;
      }
    }
  }
);

export const BookingModel = mongoose.model<IBooking>('Booking', BookingSchema);
