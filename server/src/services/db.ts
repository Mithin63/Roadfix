import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import {
  User,
  UserRole,
  MechanicProfile,
  Vehicle,
  Booking,
  BookingStatus,
  Payment,
  Invoice,
  Review,
  Complaint,
  Notification,
  ChatMessage,
  MaintenanceRecord,
  EmergencyContact,
  SparePart,
  AdditionalCharge
} from '../types';
import {
  INITIAL_USERS,
  INITIAL_MECHANIC_PROFILES,
  INITIAL_VEHICLES,
  INITIAL_BOOKINGS,
  INITIAL_REVIEWS,
  INITIAL_COMPLAINTS,
  INITIAL_NOTIFICATIONS,
  INITIAL_MAINTENANCE_RECORDS,
  INITIAL_EMERGENCY_CONTACTS
} from '../data/seeds';
import {
  UserModel,
  MechanicProfileModel,
  VehicleModel,
  BookingModel,
  ReviewModel,
  ComplaintModel,
  NotificationModel,
  ChatMessageModel,
  MaintenanceRecordModel,
  EmergencyContactModel,
  InvoiceModel,
  PaymentModel
} from '../models';

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
if (!fs.existsSync(DATA_DIR)) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  } catch (e) {
    // ignore
  }
}
const DB_FILE_PATH = path.join(DATA_DIR, 'database_store.json');
const LEGACY_DB_PATH = path.join(__dirname, '..', 'data', 'database_store.json');

export const ACTIVE_BOOKING_STATUSES: BookingStatus[] = [
  'requested',
  'accepted',
  'preparing_equipment',
  'en_route',
  'travelling',
  'arrived',
  'diagnosis_started',
  'in_progress',
  'repair_in_progress'
];

export const TERMINAL_BOOKING_STATUSES: BookingStatus[] = [
  'completed',
  'repair_completed',
  'payment_completed',
  'cancelled'
];

export class DatabasePersistenceError extends Error {
  public statusCode: number;
  constructor(message: string, statusCode: number = 503) {
    super(message);
    this.name = 'DatabasePersistenceError';
    this.statusCode = statusCode;
  }
}

export function computeInvoiceTotals(pricing: Booking['pricing']): {
  subtotal: number;
  tax: number;
  total: number;
} {
  const subtotal = Math.max(
    0,
    Math.round(
      (Number(pricing.baseService) || 0) +
        (Number(pricing.travelCharge) || 0) +
        (Number(pricing.labour) || 0) +
        (Number(pricing.parts) || 0) +
        (Number(pricing.additionalCharges) || 0)
    )
  );
  const tax = Math.round(subtotal * 0.18);
  const total = subtotal + tax;
  return { subtotal, tax, total };
}

export const VALID_STATUS_TRANSITIONS: Record<BookingStatus, BookingStatus[]> = {
  requested: ['accepted', 'cancelled'],
  accepted: ['preparing_equipment', 'en_route', 'travelling', 'cancelled'],
  preparing_equipment: ['en_route', 'travelling', 'cancelled'],
  en_route: ['arrived', 'cancelled'],
  travelling: ['arrived', 'cancelled'],
  arrived: ['diagnosis_started', 'in_progress', 'repair_in_progress', 'cancelled'],
  diagnosis_started: ['in_progress', 'repair_in_progress', 'cancelled'],
  in_progress: ['completed', 'repair_completed', 'cancelled'],
  repair_in_progress: ['completed', 'repair_completed', 'cancelled'],
  completed: ['payment_completed'],
  repair_completed: ['completed', 'payment_completed'],
  payment_completed: [],
  cancelled: []
};

export function isValidBookingStatus(status: string): status is BookingStatus {
  return Object.prototype.hasOwnProperty.call(VALID_STATUS_TRANSITIONS, status);
}

export function isValidStatusTransition(from: BookingStatus, to: BookingStatus): boolean {
  const allowed = VALID_STATUS_TRANSITIONS[from] || [];
  return allowed.includes(to);
}

// Haversine formula to compute great-circle distance between two coordinates in km
export function calculateDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371; // Earth radius in km
  const dLat = (lat2 - lat1) * (Math.PI / 180);
  const dLon = (lon2 - lon1) * (Math.PI / 180);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * (Math.PI / 180)) * Math.cos(lat2 * (Math.PI / 180)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 100) / 100;
}

class DatabaseStore {
  public users: Map<string, User> = new Map();
  public mechanics: Map<string, MechanicProfile> = new Map();
  public vehicles: Map<string, Vehicle> = new Map();
  public bookings: Map<string, Booking> = new Map();
  public payments: Map<string, Payment> = new Map();
  public invoices: Map<string, Invoice> = new Map();
  public reviews: Map<string, Review> = new Map();
  public complaints: Map<string, Complaint> = new Map();
  public notifications: Map<string, Notification> = new Map();
  public chatMessages: Map<string, ChatMessage[]> = new Map(); // bookingId -> messages
  public maintenanceRecords: Map<string, MaintenanceRecord> = new Map();
  public emergencyContacts: Map<string, EmergencyContact> = new Map();
  private lastMongoWriteError: string | null = null;

  constructor() {
    this.init();
  }

  public getLastMongoWriteError(): string | null {
    return this.lastMongoWriteError;
  }

  private persistToMongo(operation: string, fn: () => Promise<any>): void {
    if (mongoose.connection.readyState !== 1) {
      return;
    }
    fn()
      .then(() => {
        this.lastMongoWriteError = null;
      })
      .catch((err: any) => {
        const safeMsg = (err?.message || 'MongoDB write failed')
          .replace(/mongodb(\+srv)?:\/\/[^\s'"]+/gi, 'mongodb://<redacted>');
        this.lastMongoWriteError = `${operation}: ${safeMsg}`;
        console.error(`[DatabaseStore] MongoDB persistence failed (${operation}):`, safeMsg);
      });
  }

  private async persistToMongoStrict(operation: string, fn: () => Promise<any>): Promise<void> {
    const strict = process.env.NODE_ENV === 'production' || process.env.STRICT_MONGO_PERSISTENCE === 'true';
    const isConnected = mongoose.connection.readyState === 1;

    if (!isConnected) {
      if (strict) {
        const msg = `Database unavailable: cannot persist ${operation} without MongoDB connection.`;
        this.lastMongoWriteError = msg;
        throw new DatabasePersistenceError(msg, 503);
      }
      return;
    }

    try {
      await fn();
      this.lastMongoWriteError = null;
    } catch (err: any) {
      const safeMsg = (err?.message || 'MongoDB write failed')
        .replace(/mongodb(\+srv)?:\/\/[^\s'"]+/gi, 'mongodb://<redacted>');
      this.lastMongoWriteError = `${operation}: ${safeMsg}`;
      console.error(`[DatabaseStore] MongoDB strict persistence failed (${operation}):`, safeMsg);
      throw new DatabasePersistenceError(`Failed to persist ${operation} to database.`, 503);
    }
  }

  public createBackupSnapshot(reason: string = 'manual'): string | null {
    try {
      if (!fs.existsSync(DB_FILE_PATH)) return null;
      if (!fs.existsSync(BACKUP_DIR)) {
        fs.mkdirSync(BACKUP_DIR, { recursive: true });
      }
      const ts = new Date().toISOString().replace(/[:.]/g, '-');
      const backupPath = path.join(BACKUP_DIR, `database_store_${reason}_${ts}.json`);
      fs.copyFileSync(DB_FILE_PATH, backupPath);
      return backupPath;
    } catch (err: any) {
      console.error('[DatabaseStore] Backup snapshot failed:', err?.message);
      return null;
    }
  }

  public reloadFromDisk(): void {
    this.users.clear();
    this.mechanics.clear();
    this.vehicles.clear();
    this.bookings.clear();
    this.payments.clear();
    this.invoices.clear();
    this.reviews.clear();
    this.complaints.clear();
    this.notifications.clear();
    this.chatMessages.clear();
    this.maintenanceRecords.clear();
    this.emergencyContacts.clear();
    this.lastBookingSeq = 0;
    this.init();
  }

  public async syncFromMongoDB(): Promise<void> {
    try {
      const [
        mongoUsers,
        mongoMechanics,
        mongoVehicles,
        mongoBookings,
        mongoPayments,
        mongoInvoices,
        mongoReviews,
        mongoComplaints,
        mongoNotifications,
        mongoChatMessages,
        mongoMaintenance,
        mongoEmergency
      ] = await Promise.all([
        UserModel.find({}).lean(),
        MechanicProfileModel.find({}).lean(),
        VehicleModel.find({}).lean(),
        BookingModel.find({}).lean(),
        PaymentModel.find({}).lean(),
        InvoiceModel.find({}).lean(),
        ReviewModel.find({}).lean(),
        ComplaintModel.find({}).lean(),
        NotificationModel.find({}).lean(),
        ChatMessageModel.find({}).lean(),
        MaintenanceRecordModel.find({}).lean(),
        EmergencyContactModel.find({}).lean()
      ]);

      // Push any local-only records (created offline) to MongoDB before overwriting memory
      const mongoUserIds = new Set((mongoUsers || []).map((u: any) => u.id));
      for (const localUser of this.users.values()) {
        if (!mongoUserIds.has(localUser.id)) {
          await UserModel.findOneAndUpdate({ id: localUser.id }, localUser, { upsert: true }).catch(() => {});
        }
      }
      const mongoMechIds = new Set((mongoMechanics || []).map((m: any) => m.userId));
      for (const localMech of this.mechanics.values()) {
        if (!mongoMechIds.has(localMech.userId)) {
          await MechanicProfileModel.findOneAndUpdate({ userId: localMech.userId }, localMech, { upsert: true }).catch(() => {});
        }
      }
      const mongoBookingIds = new Set((mongoBookings || []).map((b: any) => b.id));
      for (const localBooking of this.bookings.values()) {
        if (!mongoBookingIds.has(localBooking.id)) {
          await BookingModel.findOneAndUpdate({ id: localBooking.id }, localBooking, { upsert: true }).catch(() => {});
        }
      }
      const mongoVehicleIds = new Set((mongoVehicles || []).map((v: any) => v.id));
      for (const localVehicle of this.vehicles.values()) {
        if (!mongoVehicleIds.has(localVehicle.id)) {
          await VehicleModel.findOneAndUpdate({ id: localVehicle.id }, localVehicle, { upsert: true }).catch(() => {});
        }
      }

      if (mongoUsers && mongoUsers.length > 0) {
        mongoUsers.forEach((u: any) => this.users.set(u.id, u));
        console.log(`[DatabaseStore] Synced ${mongoUsers.length} users from MongoDB.`);
      }
      if (mongoMechanics && mongoMechanics.length > 0) {
        mongoMechanics.forEach((m: any) => this.mechanics.set(m.userId, m));
        console.log(`[DatabaseStore] Synced ${mongoMechanics.length} mechanic profiles from MongoDB.`);
      }
      if (mongoVehicles && mongoVehicles.length > 0) {
        mongoVehicles.forEach((v: any) => this.vehicles.set(v.id, v));
        console.log(`[DatabaseStore] Synced ${mongoVehicles.length} vehicles from MongoDB.`);
      }
      if (mongoBookings && mongoBookings.length > 0) {
        mongoBookings.forEach((b: any) => this.bookings.set(b.id, b));
        console.log(`[DatabaseStore] Synced ${mongoBookings.length} bookings from MongoDB.`);
      }
      if (mongoPayments && mongoPayments.length > 0) {
        mongoPayments.forEach((p: any) => this.payments.set(p.id, p));
      }
      if (mongoInvoices && mongoInvoices.length > 0) {
        mongoInvoices.forEach((inv: any) => this.invoices.set(inv.invoiceNumber, inv));
      }
      if (mongoReviews && mongoReviews.length > 0) {
        mongoReviews.forEach((r: any) => this.reviews.set(r.id, r));
      }
      if (mongoComplaints && mongoComplaints.length > 0) {
        mongoComplaints.forEach((c: any) => this.complaints.set(c.id, c));
      }
      if (mongoNotifications && mongoNotifications.length > 0) {
        mongoNotifications.forEach((n: any) => this.notifications.set(n.id, n));
      }
      if (mongoChatMessages && mongoChatMessages.length > 0) {
        mongoChatMessages.forEach((msg: any) => {
          const existing = this.chatMessages.get(msg.bookingId) || [];
          if (!existing.some(m => m.id === msg.id)) {
            existing.push(msg);
          }
          this.chatMessages.set(msg.bookingId, existing);
        });
      }
      if (mongoMaintenance && mongoMaintenance.length > 0) {
        mongoMaintenance.forEach((m: any) => this.maintenanceRecords.set(m.id, m));
        console.log(`[DatabaseStore] Synced ${mongoMaintenance.length} maintenance records from MongoDB.`);
      }
      if (mongoEmergency && mongoEmergency.length > 0) {
        mongoEmergency.forEach((e: any) => this.emergencyContacts.set(e.id, e));
      }

      this.saveToFile();
    } catch (err: any) {
      this.lastMongoWriteError = err?.message || 'syncFromMongoDB error';
      console.error('[DatabaseStore] Error syncing from MongoDB:', err?.message || err);
    }
  }

  private init() {
    const fileToLoad = fs.existsSync(DB_FILE_PATH)
      ? DB_FILE_PATH
      : fs.existsSync(LEGACY_DB_PATH)
      ? LEGACY_DB_PATH
      : null;

    if (fileToLoad) {
      try {
        const raw = fs.readFileSync(fileToLoad, 'utf-8');
        const data = JSON.parse(raw);
        if (data.users) this.users = new Map(data.users);
        if (data.mechanics) this.mechanics = new Map(data.mechanics);
        if (data.vehicles) this.vehicles = new Map(data.vehicles);
        if (data.bookings) this.bookings = new Map(data.bookings);
        if (data.payments) this.payments = new Map(data.payments);
        if (data.invoices) this.invoices = new Map(data.invoices);
        if (data.reviews) this.reviews = new Map(data.reviews);
        if (data.complaints) this.complaints = new Map(data.complaints);
        if (data.notifications) this.notifications = new Map(data.notifications);
        if (data.chatMessages) this.chatMessages = new Map(data.chatMessages);
        if (data.maintenanceRecords) this.maintenanceRecords = new Map(data.maintenanceRecords);
        if (data.emergencyContacts) this.emergencyContacts = new Map(data.emergencyContacts);
        console.log(`[DatabaseStore] Loaded ${this.users.size} registered users from ${fileToLoad}`);
        if (fileToLoad !== DB_FILE_PATH) {
          this.saveToFile();
        }
        return;
      } catch (err) {
        console.error('[DatabaseStore] Error loading database file, falling back to seed:', err);
      }
    }
    this.seed();
    this.saveToFile();
  }

  public saveToFile() {
    try {
      const data = {
        users: Array.from(this.users.entries()),
        mechanics: Array.from(this.mechanics.entries()),
        vehicles: Array.from(this.vehicles.entries()),
        bookings: Array.from(this.bookings.entries()),
        payments: Array.from(this.payments.entries()),
        invoices: Array.from(this.invoices.entries()),
        reviews: Array.from(this.reviews.entries()),
        complaints: Array.from(this.complaints.entries()),
        notifications: Array.from(this.notifications.entries()),
        chatMessages: Array.from(this.chatMessages.entries()),
        maintenanceRecords: Array.from(this.maintenanceRecords.entries()),
        emergencyContacts: Array.from(this.emergencyContacts.entries())
      };
      fs.writeFileSync(DB_FILE_PATH, JSON.stringify(data, null, 2), 'utf-8');
    } catch (err) {
      console.error('[DatabaseStore] Failed to save database to disk:', err);
    }
  }

  private seed() {
    INITIAL_USERS.forEach(u => this.users.set(u.id, { ...u, password: u.password || 'password123' }));
    INITIAL_MECHANIC_PROFILES.forEach(m => this.mechanics.set(m.userId, { ...m }));
    INITIAL_VEHICLES.forEach(v => this.vehicles.set(v.id, { ...v }));
    INITIAL_BOOKINGS.forEach(b => {
      this.bookings.set(b.id, { ...b });
      // Generate sample chat for active bookings
      if (b.status !== 'cancelled') {
        const msgs: ChatMessage[] = [
          {
            id: `msg-${b.id}-1`,
            bookingId: b.id,
            senderId: 'system',
            senderRole: 'system',
            text: `Booking ${b.id} created and dispatched to nearby certified mechanics.`,
            timestamp: b.createdAt
          },
          {
            id: `msg-${b.id}-2`,
            bookingId: b.id,
            senderId: b.mechanicId,
            senderRole: 'mechanic',
            text: `Hello ${b.customerName}, I have received your request and gathered the necessary equipment. Heading towards you now!`,
            timestamp: new Date(new Date(b.createdAt).getTime() + 120000).toISOString()
          }
        ];
        this.chatMessages.set(b.id, msgs);
      }

      // Generate invoice if completed
      if (b.status === 'payment_completed' || b.pricing.isFinal) {
        const sub = Math.round(b.pricing.total);
        const tax = Math.round(sub * 0.18);
        const inv: Invoice = {
          invoiceNumber: `INV-${b.id.replace('RR-', '')}`,
          bookingId: b.id,
          customerId: b.customerId,
          customerName: b.customerName,
          customerPhone: b.customerPhone,
          mechanicId: b.mechanicId,
          mechanicName: b.mechanicName || 'Certified Mechanic',
          mechanicWorkshop: this.mechanics.get(b.mechanicId)?.workshopName || 'Roadfix Mobile Care',
          vehicleInfo: `${b.vehicleInfo.make} ${b.vehicleInfo.model} (${b.vehicleInfo.regNo})`,
          serviceDate: b.completedAt || b.createdAt,
          breakdownSummary: b.problemDescription,
          items: [
            { description: 'Emergency Roadside Inspection & Base Callout', amount: b.pricing.baseService },
            { description: `Travel & Dispatch Fee (${b.distanceKm} km)`, amount: b.pricing.travelCharge },
            { description: 'On-site Technical Labour', amount: b.pricing.labour },
            ...b.spareParts.map(p => ({ description: `${p.name} (Qty: ${p.quantity})`, amount: p.price * p.quantity })),
            ...b.additionalCharges.filter(c => c.approvedByCustomer).map(c => ({ description: c.description, amount: c.amount }))
          ],
          subtotal: sub,
          tax,
          total: sub + tax,
          paymentMethod: 'UPI / Digital Payment',
          paymentStatus: 'paid',
          paidAt: b.completedAt || b.createdAt
        };
        this.invoices.set(inv.invoiceNumber, inv);
      }
    });

    INITIAL_REVIEWS.forEach(r => this.reviews.set(r.id, { ...r }));
    INITIAL_COMPLAINTS.forEach(c => this.complaints.set(c.id, { ...c }));
    INITIAL_NOTIFICATIONS.forEach(n => this.notifications.set(n.id, { ...n }));
    INITIAL_MAINTENANCE_RECORDS.forEach(m => this.maintenanceRecords.set(m.id, { ...m }));
    INITIAL_EMERGENCY_CONTACTS.forEach(ec => this.emergencyContacts.set(ec.id, { ...ec }));
  }

  // User operations
  getUser(id: string): User | undefined {
    return this.users.get(id);
  }

  getUserByEmail(email: string): User | undefined {
    return Array.from(this.users.values()).find(u => u.email.toLowerCase() === email.toLowerCase());
  }

  getUserByPhone(phone: string): User | undefined {
    const normalize = (p: string) => p.replace(/\D/g, '');
    const target = normalize(phone);
    if (!target) return undefined;
    return Array.from(this.users.values()).find(u => {
      const existing = normalize(u.phone || '');
      if (!existing) return false;
      if (existing === target) return true;
      if (existing.length >= 10 && target.length >= 10) {
        return existing.slice(-10) === target.slice(-10);
      }
      return false;
    });
  }

  getAllUsers(): User[] {
    return Array.from(this.users.values());
  }

  getRegisteredUsersDetails(): any[] {
    const list: any[] = [];
    this.users.forEach((u) => {
      const { password: _pw, ...safeUser } = u;
      const vehicles = this.getVehiclesByCustomer(u.id);
      const mechanicProfile = u.role === 'mechanic' ? this.getMechanicProfile(u.id) : undefined;
      list.push({
        ...safeUser,
        vehicles,
        mechanicProfile
      });
    });
    return list;
  }

  async createUser(user: User): Promise<User> {
    const rawPw = user.password || 'password123';
    const hashedPw = rawPw.startsWith('$2a$') || rawPw.startsWith('$2b$')
      ? rawPw
      : bcrypt.hashSync(rawPw, 10);
    const toSave: User = { ...user, password: hashedPw };

    await this.persistToMongoStrict('createUser', () =>
      UserModel.findOneAndUpdate({ id: toSave.id }, toSave, { upsert: true, returnDocument: 'after' })
    );

    this.users.set(toSave.id, toSave);
    this.saveToFile();
    return toSave;
  }

  async updateUser(id: string, updates: Partial<User>): Promise<User | undefined> {
    const existing = this.users.get(id);
    if (!existing) return undefined;
    const updated = { ...existing, ...updates };

    await this.persistToMongoStrict('updateUser', () =>
      UserModel.findOneAndUpdate({ id }, updated, { upsert: true, returnDocument: 'after' })
    );

    this.users.set(id, updated);
    this.saveToFile();
    return updated;
  }

  // Mechanic operations
  getMechanicProfile(userId: string): MechanicProfile | undefined {
    return this.mechanics.get(userId);
  }

  getAllMechanics(): (Omit<User, 'password'> & { profile: MechanicProfile })[] {
    const res: (Omit<User, 'password'> & { profile: MechanicProfile })[] = [];
    this.mechanics.forEach((profile, userId) => {
      const user = this.users.get(userId);
      if (user && !user.isBlocked) {
        const { password: _pw, ...safeUser } = user;
        res.push({ ...safeUser, profile });
      }
    });
    return res;
  }

  async updateMechanicProfile(userId: string, updates: Partial<MechanicProfile>): Promise<MechanicProfile | undefined> {
    const existing = this.mechanics.get(userId);
    if (!existing && !updates.workshopName) return undefined;
    const base: MechanicProfile = existing || {
      userId,
      workshopName: updates.workshopName || 'Roadfix Mobile Care',
      experienceYears: 1,
      rating: 5.0,
      reviewCount: 0,
      isVerified: false,
      verificationDocs: {
        idProof: 'Pending',
        drivingLicense: 'Pending',
        status: 'pending'
      },
      skills: [],
      supportedVehicleTypes: ['car', 'bike', 'scooter'],
      equipment: [],
      isOnline: false,
      serviceRadiusKm: 15,
      hourlyRate: 300,
      baseServiceFee: 150,
      gpsStatus: 'disconnected',
      totalRepairs: 0,
      todayEarnings: 0,
      totalEarnings: 0,
      address: 'Location pending verification'
    };
    const updated = { ...base, ...updates, userId };

    await this.persistToMongoStrict('updateMechanicProfile', () =>
      MechanicProfileModel.findOneAndUpdate({ userId }, updated, { upsert: true, returnDocument: 'after' })
    );

    this.mechanics.set(userId, updated);
    this.saveToFile();
    return updated;
  }

  // Vehicles
  getVehiclesByCustomer(customerId: string): Vehicle[] {
    return Array.from(this.vehicles.values()).filter(v => v.customerId === customerId);
  }

  getVehicle(id: string): Vehicle | undefined {
    return this.vehicles.get(id);
  }

  async addVehicle(vehicle: Vehicle): Promise<Vehicle> {
    await this.persistToMongoStrict('addVehicle', () =>
      VehicleModel.findOneAndUpdate({ id: vehicle.id }, vehicle, { upsert: true, returnDocument: 'after' })
    );
    this.vehicles.set(vehicle.id, vehicle);
    this.saveToFile();
    return vehicle;
  }

  async deleteVehicle(id: string): Promise<boolean> {
    if (!this.vehicles.has(id)) return false;
    await this.persistToMongoStrict('deleteVehicle', () => VehicleModel.deleteOne({ id }));
    const res = this.vehicles.delete(id);
    if (res) {
      this.saveToFile();
    }
    return res;
  }

  async updateVehicle(id: string, updates: Partial<Vehicle>): Promise<Vehicle | undefined> {
    const existing = this.vehicles.get(id);
    if (!existing) return undefined;
    const updated = { ...existing, ...updates };
    await this.persistToMongoStrict('updateVehicle', () =>
      VehicleModel.findOneAndUpdate({ id }, updated, { upsert: true, returnDocument: 'after' })
    );
    this.vehicles.set(id, updated);
    this.saveToFile();
    return updated;
  }

  // Bookings
  getBooking(id: string): Booking | undefined {
    return this.bookings.get(id);
  }

  private lastBookingSeq = 0;

  getNextBookingId(): string {
    let maxId = 124;
    for (const b of this.bookings.values()) {
      const match = b.id.match(/^RR-2026-(\d+)$/);
      if (match) {
        const num = parseInt(match[1], 10);
        if (!isNaN(num) && num > maxId) {
          maxId = num;
        }
      }
    }
    this.lastBookingSeq = Math.max(this.lastBookingSeq, maxId) + 1;
    return `RR-2026-${String(this.lastBookingSeq).padStart(5, '0')}`;
  }

  getAllBookings(): Booking[] {
    return Array.from(this.bookings.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  getBookingsByCustomer(customerId: string): Booking[] {
    return this.getAllBookings().filter(b => b.customerId === customerId);
  }

  getBookingsByMechanic(mechanicId: string): Booking[] {
    return this.getAllBookings().filter(b => b.mechanicId === mechanicId);
  }

  getActiveBookingForMechanic(mechanicId: string, excludeBookingId?: string): Booking | undefined {
    const busyStatuses: BookingStatus[] = [
      'accepted',
      'preparing_equipment',
      'en_route',
      'travelling',
      'arrived',
      'diagnosis_started',
      'in_progress',
      'repair_in_progress'
    ];
    return this.getBookingsByMechanic(mechanicId).find(
      b => b.id !== excludeBookingId && busyStatuses.includes(b.status)
    );
  }

  findDuplicateActiveBooking(customerId: string, vehicleId?: string): Booking | undefined {
    return this.getBookingsByCustomer(customerId).find(b => {
      if (!ACTIVE_BOOKING_STATUSES.includes(b.status)) return false;
      if (vehicleId && b.vehicleId && b.vehicleId !== vehicleId) return false;
      return true;
    });
  }

  async createBooking(booking: Booking): Promise<Booking> {
    // Guard against duplicate booking ID or concurrent active booking for same customer/vehicle
    if (this.bookings.has(booking.id)) {
      throw new Error(`Duplicate booking ID '${booking.id}'.`);
    }

    const initialChat: ChatMessage = {
      id: `msg-${booking.id}-init`,
      bookingId: booking.id,
      senderId: 'system',
      senderRole: 'system',
      text: `Breakdown reported for ${booking.vehicleInfo.make} ${booking.vehicleInfo.model}. Request dispatched to ${booking.mechanicName || 'mechanic'}.`,
      timestamp: booking.createdAt
    };

    await this.persistToMongoStrict('createBooking', async () => {
      await BookingModel.findOneAndUpdate({ id: booking.id }, booking, { upsert: true, returnDocument: 'after' });
      await ChatMessageModel.findOneAndUpdate({ id: initialChat.id }, initialChat, { upsert: true, returnDocument: 'after' });
    });

    this.bookings.set(booking.id, booking);
    this.chatMessages.set(booking.id, [initialChat]);

    this.addNotification({
      id: `notif-${Date.now()}-m`,
      userId: booking.mechanicId,
      title: 'New Roadside Assistance Request! 🚨',
      message: `${booking.customerName} needs help with ${booking.problemType.replace(/_/g, ' ')} at ${booking.customerAddress}`,
      type: 'warning',
      bookingId: booking.id,
      read: false,
      createdAt: new Date().toISOString()
    });

    this.saveToFile();
    return booking;
  }

  async updateBooking(id: string, updates: Partial<Booking>): Promise<Booking | undefined> {
    const existing = this.bookings.get(id);
    if (!existing) return undefined;
    const updated = { ...existing, ...updates, updatedAt: new Date().toISOString() };

    await this.persistToMongoStrict('updateBooking', () =>
      BookingModel.findOneAndUpdate({ id }, updated, { upsert: true, returnDocument: 'after' })
    );

    this.bookings.set(id, updated);
    this.saveToFile();
    return updated;
  }

  async updateBookingStatus(
    id: string,
    status: BookingStatus,
    note?: string,
    actor?: { id?: string; role?: UserRole | 'system' }
  ): Promise<Booking | undefined> {
    const existing = this.bookings.get(id);
    if (!existing) return undefined;

    if (!isValidStatusTransition(existing.status, status)) {
      throw new Error(`Invalid booking status transition from '${existing.status}' to '${status}'.`);
    }

    const now = new Date().toISOString();
    const updated: Booking = {
      ...existing,
      status,
      updatedAt: now,
      completedAt:
        status === 'completed' || status === 'repair_completed' || status === 'payment_completed'
          ? now
          : existing.completedAt,
      timeline: [
        ...(existing.timeline || []),
        {
          status,
          timestamp: now,
          note: note || `Status updated to ${status.replace(/_/g, ' ')}`,
          updatedBy: actor?.id,
          actorRole: actor?.role || 'system'
        }
      ]
    };

    const statusMsg: ChatMessage = {
      id: `msg-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      bookingId: id,
      senderId: 'system',
      senderRole: 'system',
      text: `Status update: ${status.replace(/_/g, ' ').toUpperCase()}${note ? ` - ${note}` : ''}`,
      timestamp: now
    };

    await this.persistToMongoStrict('updateBookingStatus', async () => {
      await BookingModel.findOneAndUpdate({ id }, updated, { upsert: true, returnDocument: 'after' });
      await ChatMessageModel.findOneAndUpdate({ id: statusMsg.id }, statusMsg, { upsert: true, returnDocument: 'after' });
    });

    this.bookings.set(id, updated);
    const chatList = this.chatMessages.get(id) || [];
    chatList.push(statusMsg);
    this.chatMessages.set(id, chatList);

    this.addNotification({
      id: `notif-${Date.now()}-c`,
      userId: updated.customerId,
      title: `Update on Booking ${updated.id}`,
      message: `Job status updated to ${status.replace(/_/g, ' ')}`,
      type: 'info',
      bookingId: updated.id,
      read: false,
      createdAt: now
    });

    this.saveToFile();
    return updated;
  }

  async addSparePartToBooking(bookingId: string, part: SparePart): Promise<Booking | undefined> {
    const booking = this.bookings.get(bookingId);
    if (!booking) return undefined;

    const updatedSpareParts = [...(booking.spareParts || []), part];
    const partsTotal = updatedSpareParts.reduce((sum, p) => sum + p.price * p.quantity, 0);
    const updatedPricing = {
      ...booking.pricing,
      parts: partsTotal,
      total:
        booking.pricing.baseService +
        booking.pricing.travelCharge +
        booking.pricing.labour +
        partsTotal +
        booking.pricing.additionalCharges
    };
    const updated: Booking = {
      ...booking,
      spareParts: updatedSpareParts,
      pricing: updatedPricing,
      updatedAt: new Date().toISOString()
    };

    await this.persistToMongoStrict('addSparePartToBooking', () =>
      BookingModel.findOneAndUpdate({ id: bookingId }, updated, { upsert: true, returnDocument: 'after' })
    );
    this.bookings.set(bookingId, updated);
    this.saveToFile();
    return updated;
  }

  async addAdditionalChargeToBooking(bookingId: string, charge: AdditionalCharge): Promise<Booking | undefined> {
    const booking = this.bookings.get(bookingId);
    if (!booking) return undefined;

    const updated: Booking = {
      ...booking,
      additionalCharges: [...(booking.additionalCharges || []), charge],
      updatedAt: new Date().toISOString()
    };

    await this.persistToMongoStrict('addAdditionalChargeToBooking', () =>
      BookingModel.findOneAndUpdate({ id: bookingId }, updated, { upsert: true, returnDocument: 'after' })
    );

    this.bookings.set(bookingId, updated);
    // Notify customer to approve
    this.addNotification({
      id: `notif-${Date.now()}-charge`,
      userId: booking.customerId,
      title: 'Additional Charge Approval Needed ⚠️',
      message: `Mechanic requested additional charge: ₹${charge.amount} for "${charge.description}". Please approve or reject in tracking screen.`,
      type: 'warning',
      bookingId: booking.id,
      read: false,
      createdAt: new Date().toISOString()
    });
    this.saveToFile();
    return updated;
  }

  async approveAdditionalCharge(bookingId: string, chargeId: string, approved: boolean): Promise<Booking | undefined> {
    const booking = this.bookings.get(bookingId);
    if (!booking) return undefined;

    const target = booking.additionalCharges.find(c => c.id === chargeId);
    if (!target) return undefined;

    const updatedCharges = booking.additionalCharges.map(c =>
      c.id === chargeId ? { ...c, approvedByCustomer: approved } : c
    );
    const approvedChargesTotal = updatedCharges
      .filter(c => c.approvedByCustomer)
      .reduce((sum, c) => sum + c.amount, 0);

    const updatedPricing = {
      ...booking.pricing,
      additionalCharges: approvedChargesTotal,
      total:
        booking.pricing.baseService +
        booking.pricing.travelCharge +
        booking.pricing.labour +
        booking.pricing.parts +
        approvedChargesTotal
    };
    const updated: Booking = {
      ...booking,
      additionalCharges: updatedCharges,
      pricing: updatedPricing,
      updatedAt: new Date().toISOString()
    };

    await this.persistToMongoStrict('approveAdditionalCharge', () =>
      BookingModel.findOneAndUpdate({ id: bookingId }, updated, { upsert: true, returnDocument: 'after' })
    );

    this.bookings.set(bookingId, updated);
    this.saveToFile();
    return updated;
  }

  async updateBookingPricing(bookingId: string, pricingUpdates: Partial<Booking['pricing']>, workNotes?: string, diagnosisNotes?: string): Promise<Booking | undefined> {
    const booking = this.bookings.get(bookingId);
    if (!booking) return undefined;

    const mergedPricing = { ...booking.pricing, ...pricingUpdates };
    mergedPricing.total =
      mergedPricing.baseService +
      mergedPricing.travelCharge +
      mergedPricing.labour +
      mergedPricing.parts +
      mergedPricing.additionalCharges;

    const updated: Booking = {
      ...booking,
      ...(workNotes !== undefined ? { workPerformed: workNotes } : {}),
      ...(diagnosisNotes !== undefined ? { mechanicDiagnosisNotes: diagnosisNotes } : {}),
      pricing: mergedPricing,
      updatedAt: new Date().toISOString()
    };

    await this.persistToMongoStrict('updateBookingPricing', () =>
      BookingModel.findOneAndUpdate({ id: bookingId }, updated, { upsert: true, returnDocument: 'after' })
    );

    this.bookings.set(bookingId, updated);
    this.saveToFile();
    return updated;
  }

  // Invoices & Payments
  getInvoiceByBookingId(bookingId: string): Invoice | undefined {
    return Array.from(this.invoices.values()).find(inv => inv.bookingId === bookingId);
  }

  getAllInvoices(): Invoice[] {
    return Array.from(this.invoices.values());
  }

  createInvoice(invoice: Invoice): Invoice {
    this.invoices.set(invoice.invoiceNumber, invoice);
    this.saveToFile();
    this.persistToMongo('createInvoice', () =>
      InvoiceModel.findOneAndUpdate({ invoiceNumber: invoice.invoiceNumber }, invoice, { upsert: true, returnDocument: 'after' })
    );
    return invoice;
  }

  hasSuccessfulPaymentForBooking(bookingId: string): boolean {
    return Array.from(this.payments.values()).some(
      p => p.bookingId === bookingId && p.status === 'success'
    );
  }

  async createPayment(payment: Payment): Promise<Payment> {
    if (this.hasSuccessfulPaymentForBooking(payment.bookingId)) {
      throw new Error(`Payment already recorded for booking ${payment.bookingId}.`);
    }

    const existingBooking = this.bookings.get(payment.bookingId);
    if (!existingBooking) {
      throw new Error(`Booking ${payment.bookingId} not found.`);
    }

    if (!isValidStatusTransition(existingBooking.status, 'payment_completed')) {
      throw new Error(`Booking ${payment.bookingId} in status '${existingBooking.status}' is not eligible for payment.`);
    }

    const totals = computeInvoiceTotals(existingBooking.pricing);
    const verifiedPayment: Payment = {
      ...payment,
      amount: totals.total
    };

    const now = new Date().toISOString();
    const updatedBooking: Booking = {
      ...existingBooking,
      status: 'payment_completed',
      updatedAt: now,
      completedAt: existingBooking.completedAt || now,
      pricing: {
        ...existingBooking.pricing,
        total: totals.subtotal,
        isFinal: true
      },
      timeline: [
        ...(existingBooking.timeline || []),
        {
          status: 'payment_completed',
          timestamp: now,
          note: `Payment of ₹${verifiedPayment.amount} (incl. ₹${totals.tax} GST) settled via ${verifiedPayment.method.toUpperCase()}`,
          updatedBy: verifiedPayment.customerId,
          actorRole: 'customer'
        }
      ]
    };

    const mechProfile = this.mechanics.get(existingBooking.mechanicId);
    const updatedMechProfile = mechProfile
      ? {
          ...mechProfile,
          todayEarnings: mechProfile.todayEarnings + verifiedPayment.amount,
          totalEarnings: mechProfile.totalEarnings + verifiedPayment.amount,
          totalRepairs: mechProfile.totalRepairs + 1
        }
      : undefined;

    const inv: Invoice = {
      invoiceNumber: `INV-${existingBooking.id.replace('RR-', '')}`,
      bookingId: existingBooking.id,
      customerId: existingBooking.customerId,
      customerName: existingBooking.customerName,
      customerPhone: existingBooking.customerPhone,
      mechanicId: existingBooking.mechanicId,
      mechanicName: existingBooking.mechanicName || 'Certified Mechanic',
      mechanicWorkshop: updatedMechProfile?.workshopName || 'Roadfix Mobile Care',
      vehicleInfo: `${existingBooking.vehicleInfo.make} ${existingBooking.vehicleInfo.model} (${existingBooking.vehicleInfo.regNo})`,
      serviceDate: now,
      breakdownSummary: existingBooking.problemDescription,
      items: [
        { description: 'Emergency Roadside Inspection & Base Callout', amount: existingBooking.pricing.baseService },
        { description: `Travel & Dispatch Fee (${existingBooking.distanceKm} km)`, amount: existingBooking.pricing.travelCharge },
        { description: 'On-site Technical Labour', amount: existingBooking.pricing.labour },
        ...existingBooking.spareParts.map(p => ({ description: `${p.name} (Qty: ${p.quantity})`, amount: p.price * p.quantity })),
        ...existingBooking.additionalCharges.filter(c => c.approvedByCustomer).map(c => ({ description: c.description, amount: c.amount }))
      ],
      subtotal: totals.subtotal,
      tax: totals.tax,
      total: totals.total,
      paymentMethod: verifiedPayment.method.toUpperCase(),
      paymentStatus: 'paid',
      paidAt: verifiedPayment.paidAt
    };

    await this.persistToMongoStrict('createPayment', async () => {
      await PaymentModel.findOneAndUpdate({ id: verifiedPayment.id }, verifiedPayment, { upsert: true, returnDocument: 'after' });
      await BookingModel.findOneAndUpdate({ id: updatedBooking.id }, updatedBooking, { upsert: true, returnDocument: 'after' });
      if (updatedMechProfile) {
        await MechanicProfileModel.findOneAndUpdate({ userId: updatedBooking.mechanicId }, updatedMechProfile, { upsert: true, returnDocument: 'after' });
      }
      await InvoiceModel.findOneAndUpdate({ invoiceNumber: inv.invoiceNumber }, inv, { upsert: true, returnDocument: 'after' });
    });

    this.payments.set(verifiedPayment.id, verifiedPayment);
    this.bookings.set(updatedBooking.id, updatedBooking);
    if (updatedMechProfile) {
      this.mechanics.set(updatedBooking.mechanicId, updatedMechProfile);
    }
    this.invoices.set(inv.invoiceNumber, inv);
    this.saveToFile();
    return verifiedPayment;
  }

  // Reviews
  getReviewByBookingId(bookingId: string): Review | undefined {
    return Array.from(this.reviews.values()).find(r => r.bookingId === bookingId);
  }

  getReviewsByMechanic(mechanicId: string): Review[] {
    return Array.from(this.reviews.values()).filter(r => r.mechanicId === mechanicId);
  }

  getAllReviews(): Review[] {
    return Array.from(this.reviews.values());
  }

  async addReview(review: Review): Promise<Review> {
    if (this.getReviewByBookingId(review.bookingId)) {
      throw new Error(`A review has already been submitted for booking ${review.bookingId}.`);
    }

    const existingMechReviews = this.getReviewsByMechanic(review.mechanicId);
    const combined = [...existingMechReviews, review];
    const avg = combined.reduce((sum, r) => sum + r.overallRating, 0) / combined.length;
    const profile = this.mechanics.get(review.mechanicId);
    const updatedProfile = profile
      ? {
          ...profile,
          rating: Math.round(avg * 10) / 10,
          reviewCount: combined.length
        }
      : undefined;

    await this.persistToMongoStrict('addReview', async () => {
      await ReviewModel.findOneAndUpdate({ id: review.id }, review, { upsert: true, returnDocument: 'after' });
      if (updatedProfile) {
        await MechanicProfileModel.findOneAndUpdate({ userId: review.mechanicId }, updatedProfile, { upsert: true, returnDocument: 'after' });
      }
    });

    this.reviews.set(review.id, review);
    if (updatedProfile) {
      this.mechanics.set(review.mechanicId, updatedProfile);
    }
    this.saveToFile();
    return review;
  }

  // Notifications
  getNotificationsByUser(userId: string): Notification[] {
    return Array.from(this.notifications.values())
      .filter(n => n.userId === userId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  addNotification(notification: Notification): Notification {
    this.notifications.set(notification.id, notification);
    this.saveToFile();
    this.persistToMongo('addNotification', () =>
      NotificationModel.findOneAndUpdate({ id: notification.id }, notification, { upsert: true, returnDocument: 'after' })
    );
    return notification;
  }

  markNotificationAsRead(id: string): boolean {
    const notif = this.notifications.get(id);
    if (!notif) return false;
    notif.read = true;
    this.notifications.set(id, notif);
    this.saveToFile();
    this.persistToMongo('markNotificationAsRead', () =>
      NotificationModel.findOneAndUpdate({ id }, { read: true }, { returnDocument: 'after' })
    );
    return true;
  }

  // Chat
  getChatMessages(bookingId: string): ChatMessage[] {
    return this.chatMessages.get(bookingId) || [];
  }

  addChatMessage(bookingId: string, message: ChatMessage): ChatMessage {
    const list = this.chatMessages.get(bookingId) || [];
    list.push(message);
    this.chatMessages.set(bookingId, list);
    this.saveToFile();
    this.persistToMongo('addChatMessage', () =>
      ChatMessageModel.findOneAndUpdate({ id: message.id }, message, { upsert: true, returnDocument: 'after' })
    );
    return message;
  }

  // Maintenance
  getMaintenanceByCustomer(customerId: string): MaintenanceRecord[] {
    return Array.from(this.maintenanceRecords.values()).filter(m => m.customerId === customerId);
  }

  addMaintenanceRecord(record: MaintenanceRecord): MaintenanceRecord {
    this.maintenanceRecords.set(record.id, record);
    this.saveToFile();
    this.persistToMongo('addMaintenanceRecord', () =>
      MaintenanceRecordModel.findOneAndUpdate({ id: record.id }, record, { upsert: true, returnDocument: 'after' })
    );
    return record;
  }

  // Emergency Contacts
  getEmergencyContacts(customerId: string): EmergencyContact[] {
    return Array.from(this.emergencyContacts.values()).filter(ec => ec.customerId === customerId);
  }

  addEmergencyContact(contact: EmergencyContact): EmergencyContact {
    this.emergencyContacts.set(contact.id, contact);
    this.saveToFile();
    this.persistToMongo('addEmergencyContact', () =>
      EmergencyContactModel.findOneAndUpdate({ id: contact.id }, contact, { upsert: true, returnDocument: 'after' })
    );
    return contact;
  }

  deleteEmergencyContact(id: string): boolean {
    const res = this.emergencyContacts.delete(id);
    if (res) {
      this.saveToFile();
      this.persistToMongo('deleteEmergencyContact', () => EmergencyContactModel.deleteOne({ id }));
    }
    return res;
  }

  // Complaints
  getAllComplaints(): Complaint[] {
    return Array.from(this.complaints.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  getComplaintsByCustomer(customerId: string): Complaint[] {
    return this.getAllComplaints().filter(c => c.customerId === customerId);
  }

  getComplaintById(id: string): Complaint | undefined {
    return this.complaints.get(id);
  }

  async createComplaint(complaint: Complaint): Promise<Complaint> {
    await this.persistToMongoStrict('createComplaint', () =>
      ComplaintModel.findOneAndUpdate({ id: complaint.id }, complaint, { upsert: true, returnDocument: 'after' })
    );
    this.complaints.set(complaint.id, complaint);
    this.saveToFile();
    return complaint;
  }

  async updateComplaintStatus(id: string, status: Complaint['status'], resolutionNote?: string): Promise<Complaint | undefined> {
    const existing = this.complaints.get(id);
    if (!existing) return undefined;
    const now = new Date().toISOString();
    const updated: Complaint = {
      ...existing,
      status,
      updatedAt: now,
      ...(resolutionNote !== undefined ? { resolutionNote } : {}),
      ...(status === 'resolved' || status === 'dismissed' ? { resolvedAt: now } : {})
    };
    await this.persistToMongoStrict('updateComplaintStatus', () =>
      ComplaintModel.findOneAndUpdate({ id }, updated, { upsert: true, returnDocument: 'after' })
    );
    this.complaints.set(id, updated);
    this.saveToFile();
    return updated;
  }
}

export const db = new DatabaseStore();
