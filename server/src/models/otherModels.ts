import mongoose, { Schema, Document } from 'mongoose';

// 1. Review Model
export interface IReviewDocument extends Document {
  id: string;
  bookingId: string;
  customerId: string;
  customerName: string;
  customerAvatar?: string;
  mechanicId: string;
  overallRating: number;
  responseTimeRating?: number;
  repairQualityRating?: number;
  pricingTransparencyRating?: number;
  speedRating?: number;
  professionalismRating: number;
  fairPriceRating?: number;
  comment: string;
  createdAt: string;
}

const ReviewSchema = new Schema<IReviewDocument>({
  id: { type: String, required: true, unique: true, index: true },
  bookingId: { type: String, required: true },
  customerId: { type: String, required: true },
  customerName: { type: String, required: true },
  customerAvatar: { type: String },
  mechanicId: { type: String, required: true, index: true },
  overallRating: { type: Number, required: true },
  responseTimeRating: { type: Number, default: 5 },
  repairQualityRating: { type: Number, default: 5 },
  pricingTransparencyRating: { type: Number, default: 5 },
  speedRating: { type: Number, default: 5 },
  professionalismRating: { type: Number, default: 5 },
  fairPriceRating: { type: Number, default: 5 },
  comment: { type: String, default: '' },
  createdAt: { type: String, default: () => new Date().toISOString() }
}, { timestamps: true });

export const ReviewModel = mongoose.model<IReviewDocument>('Review', ReviewSchema);

// 2. Notification Model
export interface INotificationDocument extends Document {
  id: string;
  userId: string;
  title: string;
  message: string;
  type: 'info' | 'warning' | 'success' | 'danger' | 'emergency';
  bookingId?: string;
  read: boolean;
  createdAt: string;
}

const NotificationSchema = new Schema<INotificationDocument>({
  id: { type: String, required: true, unique: true, index: true },
  userId: { type: String, required: true, index: true },
  title: { type: String, required: true },
  message: { type: String, required: true },
  type: { type: String, enum: ['info', 'warning', 'success', 'danger', 'emergency'], default: 'info' },
  bookingId: { type: String },
  read: { type: Boolean, default: false },
  createdAt: { type: String, default: () => new Date().toISOString() }
}, { timestamps: true });

export const NotificationModel = mongoose.model<INotificationDocument>('Notification', NotificationSchema);

// 3. ChatMessage Model
export interface IChatMessageDocument extends Document {
  id: string;
  bookingId: string;
  senderId: string;
  senderRole: 'customer' | 'mechanic' | 'system';
  text: string;
  imageUrl?: string;
  timestamp: string;
}

const ChatMessageSchema = new Schema<IChatMessageDocument>({
  id: { type: String, required: true, unique: true, index: true },
  bookingId: { type: String, required: true, index: true },
  senderId: { type: String, required: true },
  senderRole: { type: String, enum: ['customer', 'mechanic', 'system'], required: true },
  text: { type: String, required: true },
  imageUrl: { type: String },
  timestamp: { type: String, default: () => new Date().toISOString() }
}, { timestamps: true });

export const ChatMessageModel = mongoose.model<IChatMessageDocument>('ChatMessage', ChatMessageSchema);

// 4. Complaint Model
export interface IComplaintDocument extends Document {
  id: string;
  customerId: string;
  customerName: string;
  mechanicId: string;
  mechanicName: string;
  bookingId: string;
  category?: 'overcharging' | 'delay' | 'bad_behaviour' | 'poor_repair' | 'safety_concern' | 'other';
  reason?: string;
  issueType?: 'overcharging' | 'delay' | 'bad_behaviour' | 'poor_repair' | 'safety_concern' | 'other';
  description: string;
  status: 'open' | 'investigating' | 'resolved' | 'dismissed' | 'pending' | 'under_investigation' | 'refunded' | 'rejected';
  resolutionNote?: string;
  createdAt: string;
  updatedAt?: string;
  resolvedAt?: string;
}

const ComplaintSchema = new Schema<IComplaintDocument>({
  id: { type: String, required: true, unique: true, index: true },
  customerId: { type: String, required: true, index: true },
  customerName: { type: String, required: true },
  mechanicId: { type: String, required: true },
  mechanicName: { type: String, required: true },
  bookingId: { type: String, required: true, index: true },
  category: { type: String, enum: ['overcharging', 'delay', 'bad_behaviour', 'poor_repair', 'safety_concern', 'other'], default: 'other' },
  reason: { type: String },
  issueType: { type: String, enum: ['overcharging', 'delay', 'bad_behaviour', 'poor_repair', 'safety_concern', 'other'], default: 'other' },
  description: { type: String, required: true },
  status: {
    type: String,
    enum: ['open', 'investigating', 'resolved', 'dismissed', 'pending', 'under_investigation', 'refunded', 'rejected'],
    default: 'open'
  },
  resolutionNote: { type: String },
  createdAt: { type: String, default: () => new Date().toISOString() },
  updatedAt: { type: String },
  resolvedAt: { type: String }
}, { timestamps: true });

export const ComplaintModel = mongoose.model<IComplaintDocument>('Complaint', ComplaintSchema);

// 5. MaintenanceRecord Model
export interface IMaintenanceRecordDocument extends Document {
  id: string;
  customerId: string;
  vehicleId: string;
  vehicleName?: string;
  serviceType: string;
  date: string;
  odometerKm: number;
  cost?: number;
  notes?: string;
  reminderMonths?: number;
  nextDueKm?: number;
  nextDueDate?: string;
  isDueSoon?: boolean;
}

const MaintenanceRecordSchema = new Schema<IMaintenanceRecordDocument>({
  id: { type: String, required: true, unique: true, index: true },
  customerId: { type: String, required: true, index: true },
  vehicleId: { type: String, required: true, index: true },
  vehicleName: { type: String, default: '' },
  serviceType: { type: String, required: true },
  date: { type: String, required: true },
  odometerKm: { type: Number, required: true },
  cost: { type: Number, default: 0 },
  notes: { type: String, default: '' },
  reminderMonths: { type: Number, default: 6 },
  nextDueKm: { type: Number },
  nextDueDate: { type: String },
  isDueSoon: { type: Boolean, default: false }
}, {
  timestamps: true,
  toJSON: {
    virtuals: true,
    transform: (_doc, ret: any) => {
      delete ret._id;
      delete ret.__v;
      return ret;
    }
  }
});

export const MaintenanceRecordModel = mongoose.model<IMaintenanceRecordDocument>('MaintenanceRecord', MaintenanceRecordSchema);

// 6. EmergencyContact Model
export interface IEmergencyContactDocument extends Document {
  id: string;
  customerId: string;
  name: string;
  relationship: string;
  phone: string;
}

const EmergencyContactSchema = new Schema<IEmergencyContactDocument>({
  id: { type: String, required: true, unique: true, index: true },
  customerId: { type: String, required: true, index: true },
  name: { type: String, required: true },
  relationship: { type: String, required: true },
  phone: { type: String, required: true }
}, { timestamps: true });

export const EmergencyContactModel = mongoose.model<IEmergencyContactDocument>('EmergencyContact', EmergencyContactSchema);

// 7. Invoice Model
export interface IInvoiceDocument extends Document {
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
  items: Array<{ description: string; amount: number }>;
  subtotal: number;
  tax: number;
  total: number;
  paymentMethod: string;
  paymentStatus: 'pending' | 'paid';
  paidAt?: string;
}

const InvoiceSchema = new Schema<IInvoiceDocument>({
  invoiceNumber: { type: String, required: true, unique: true, index: true },
  bookingId: { type: String, required: true },
  customerId: { type: String, required: true },
  customerName: { type: String, required: true },
  customerPhone: { type: String, required: true },
  mechanicId: { type: String, required: true },
  mechanicName: { type: String, required: true },
  mechanicWorkshop: { type: String, default: 'Roadfix Mobile Care' },
  vehicleInfo: { type: String, required: true },
  serviceDate: { type: String, required: true },
  breakdownSummary: { type: String, required: true },
  items: [
    {
      description: { type: String, required: true },
      amount: { type: Number, required: true }
    }
  ],
  subtotal: { type: Number, required: true },
  tax: { type: Number, required: true },
  total: { type: Number, required: true },
  paymentMethod: { type: String, default: 'UPI' },
  paymentStatus: { type: String, enum: ['pending', 'paid'], default: 'paid' },
  paidAt: { type: String }
}, { timestamps: true });

export const InvoiceModel = mongoose.model<IInvoiceDocument>('Invoice', InvoiceSchema);

// 8. Payment Model
export interface IPaymentDocument extends Document {
  id: string;
  bookingId: string;
  customerId?: string;
  mechanicId?: string;
  amount: number;
  method: 'upi' | 'card' | 'cash' | 'wallet';
  upiId?: string;
  cardLast4?: string;
  status: 'success' | 'failed' | 'pending';
  transactionRef: string;
  paidAt: string;
}

const PaymentSchema = new Schema<IPaymentDocument>({
  id: { type: String, required: true, unique: true, index: true },
  bookingId: { type: String, required: true, index: true },
  customerId: { type: String },
  mechanicId: { type: String },
  amount: { type: Number, required: true },
  method: { type: String, enum: ['upi', 'card', 'cash', 'wallet'], default: 'upi' },
  upiId: { type: String },
  cardLast4: { type: String },
  status: { type: String, enum: ['success', 'failed', 'pending'], default: 'success' },
  transactionRef: { type: String, required: true },
  paidAt: { type: String, default: () => new Date().toISOString() }
}, {
  timestamps: true,
  toJSON: {
    virtuals: true,
    transform: (_doc, ret: any) => {
      delete ret._id;
      delete ret.__v;
      return ret;
    }
  }
});

export const PaymentModel = mongoose.model<IPaymentDocument>('Payment', PaymentSchema);
