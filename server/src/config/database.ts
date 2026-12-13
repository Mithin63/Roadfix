import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import {
  UserModel,
  MechanicProfileModel,
  VehicleModel,
  BookingModel,
  ReviewModel,
  NotificationModel,
  MaintenanceRecordModel,
  EmergencyContactModel,
  ComplaintModel,
  InvoiceModel,
  PaymentModel,
  ChatMessageModel
} from '../models';
import {
  INITIAL_USERS,
  INITIAL_MECHANIC_PROFILES,
  INITIAL_VEHICLES,
  INITIAL_BOOKINGS,
  INITIAL_REVIEWS,
  INITIAL_NOTIFICATIONS,
  INITIAL_MAINTENANCE_RECORDS,
  INITIAL_EMERGENCY_CONTACTS,
  INITIAL_COMPLAINTS
} from '../data/seeds';
import { db } from '../services/db';

let isMongoConnected = false;
let lastMongoError: string | null = null;
let lastMongoSyncAt: string | null = null;

// Helper to mask MongoDB URI credentials for secure logging
export const maskMongoUri = (uri: string): string => {
  return uri.replace(/\/\/([^:]+):([^@]+)@/, '//$1:*****@');
};

// Sanitize error messages so credentials/URIs are never leaked in responses
export const sanitizeDbError = (msg: string): string => {
  return msg
    .replace(/mongodb(\+srv)?:\/\/[^\s'"]+/gi, 'mongodb://<redacted>')
    .replace(/\/\/([^:]+):([^@]+)@/g, '//<redacted>@');
};

// Setup Mongoose connection event listeners
mongoose.connection.on('connected', () => {
  isMongoConnected = true;
  lastMongoError = null;
});

mongoose.connection.on('error', (err) => {
  isMongoConnected = false;
  lastMongoError = sanitizeDbError(err?.message || 'MongoDB connection error');
  console.error('❌ MongoDB connection error:', lastMongoError);
});

mongoose.connection.on('disconnected', () => {
  isMongoConnected = false;
  console.warn('⚠️ MongoDB disconnected.');
});

export const getDatabaseStatus = () => {
  const connected = isDatabaseConnected();
  const hasEnvUri = Boolean(process.env.MONGODB_URI && process.env.MONGODB_URI.trim());
  return {
    mongoConnected: connected,
    persistenceMode: connected ? 'mongodb' : 'temporary_local_fallback',
    isPermanent: connected,
    uriConfigured: hasEnvUri,
    uriSource: hasEnvUri ? 'env:MONGODB_URI' : 'default_localhost',
    lastError: connected ? null : lastMongoError,
    lastSyncAt: lastMongoSyncAt,
    lastWriteError: db.getLastMongoWriteError(),
    warning: connected
      ? null
      : 'MongoDB is NOT connected. Data is only stored in temporary local JSON fallback and will not persist across ephemeral container restarts.'
  };
};

export const connectMongoDB = async (): Promise<boolean> => {
  const envUri = process.env.MONGODB_URI?.trim();
  const uri = envUri || 'mongodb://127.0.0.1:27017/roadfix';
  const masked = maskMongoUri(uri);

  if (!envUri && process.env.NODE_ENV === 'production') {
    console.error('❌ MONGODB_URI environment variable is not set in production! Falling back to localhost will fail on Render.');
  }

  try {
    mongoose.set('strictQuery', false);
    await mongoose.connect(uri, {
      serverSelectionTimeoutMS: 5000,
      connectTimeoutMS: 10000
    });

    isMongoConnected = mongoose.connection.readyState === 1;
    lastMongoError = null;
    console.log(`\n========================================`);
    console.log(`🍃 Connected to MongoDB successfully!`);
    console.log(`📌 MongoDB URI (${envUri ? 'MONGODB_URI' : 'default'}): ${masked}`);
    console.log(`========================================\n`);

    // Safely back up local store before reconciling/migrating with MongoDB
    db.createBackupSnapshot('pre-mongo-sync');

    // Seed or safely migrate existing local JSON records to MongoDB
    await seedOrMigrateMongoDB();

    // Hydrate application memory and reconcile local-only records with MongoDB
    await db.syncFromMongoDB();
    lastMongoSyncAt = new Date().toISOString();

    return true;
  } catch (err: any) {
    isMongoConnected = false;
    lastMongoError = sanitizeDbError(err?.message || 'Unable to connect to MongoDB');
    console.error(`\n❌ MongoDB connection failed for ${masked}: ${lastMongoError}`);
    console.warn(`⚠️ WARNING: Running in TEMPORARY LOCAL JSON FALLBACK mode. Changes are NOT persisted to MongoDB.`);
    console.warn(`👉 Set a valid MONGODB_URI in Render environment variables or server/.env for permanent persistence.\n`);
    return false;
  }
};

export const isDatabaseConnected = (): boolean => {
  return isMongoConnected && mongoose.connection.readyState === 1;
};

function ensureHashedPassword(pw?: string): string {
  const raw = pw || 'password123';
  if (raw.startsWith('$2a$') || raw.startsWith('$2b$')) return raw;
  return bcrypt.hashSync(raw, 10);
}

// Seed initial demo data OR safely migrate existing local records when MongoDB is empty
export async function seedOrMigrateMongoDB(): Promise<void> {
  try {
    const userCount = await UserModel.countDocuments();
    const bookingCount = await BookingModel.countDocuments();

    if (userCount === 0 && bookingCount === 0) {
      // Prefer existing in-memory/JSON store records (preserving registered users & bookings),
      // falling back to INITIAL_* seeds if empty.
      const existingUsers = db.getAllUsers();
      const usersToInsert = (existingUsers.length > 0 ? existingUsers : INITIAL_USERS).map(u => ({
        ...u,
        password: ensureHashedPassword(u.password)
      }));

      const existingMechanics = Array.from(db.mechanics.values());
      const mechanicsToInsert = existingMechanics.length > 0 ? existingMechanics : INITIAL_MECHANIC_PROFILES;

      const existingVehicles = Array.from(db.vehicles.values());
      const vehiclesToInsert = existingVehicles.length > 0 ? existingVehicles : INITIAL_VEHICLES;

      const existingBookings = db.getAllBookings();
      const bookingsToInsert = existingBookings.length > 0 ? existingBookings : INITIAL_BOOKINGS;

      const existingReviews = db.getAllReviews();
      const reviewsToInsert = existingReviews.length > 0 ? existingReviews : INITIAL_REVIEWS;

      const existingNotifs = Array.from(db.notifications.values());
      const notifsToInsert = existingNotifs.length > 0 ? existingNotifs : INITIAL_NOTIFICATIONS;

      const existingMaint = Array.from(db.maintenanceRecords.values());
      const maintToInsert = existingMaint.length > 0 ? existingMaint : INITIAL_MAINTENANCE_RECORDS;

      const existingContacts = Array.from(db.emergencyContacts.values());
      const contactsToInsert = existingContacts.length > 0 ? existingContacts : INITIAL_EMERGENCY_CONTACTS;

      const existingComplaints = db.getAllComplaints();
      const complaintsToInsert = existingComplaints.length > 0 ? existingComplaints : INITIAL_COMPLAINTS;

      console.log(`🌱 MongoDB collections empty. Migrating ${usersToInsert.length} users and ${bookingsToInsert.length} bookings into MongoDB...`);

      if (usersToInsert.length > 0) await UserModel.insertMany(usersToInsert, { ordered: false }).catch(e => console.error('User migration warning:', sanitizeDbError(e.message)));
      if (mechanicsToInsert.length > 0) await MechanicProfileModel.insertMany(mechanicsToInsert, { ordered: false }).catch(e => console.error('Mechanic migration warning:', sanitizeDbError(e.message)));
      if (vehiclesToInsert.length > 0) await VehicleModel.insertMany(vehiclesToInsert, { ordered: false }).catch(e => console.error('Vehicle migration warning:', sanitizeDbError(e.message)));
      if (bookingsToInsert.length > 0) await BookingModel.insertMany(bookingsToInsert as any[], { ordered: false }).catch(e => console.error('Booking migration warning:', sanitizeDbError(e.message)));
      if (reviewsToInsert.length > 0) await ReviewModel.insertMany(reviewsToInsert, { ordered: false }).catch(e => console.error('Review migration warning:', sanitizeDbError(e.message)));
      if (notifsToInsert.length > 0) await NotificationModel.insertMany(notifsToInsert, { ordered: false }).catch(e => console.error('Notification migration warning:', sanitizeDbError(e.message)));
      if (maintToInsert.length > 0) await MaintenanceRecordModel.insertMany(maintToInsert, { ordered: false }).catch(e => console.error('Maintenance migration warning:', sanitizeDbError(e.message)));
      if (contactsToInsert.length > 0) await EmergencyContactModel.insertMany(contactsToInsert, { ordered: false }).catch(e => console.error('Contact migration warning:', sanitizeDbError(e.message)));
      if (complaintsToInsert.length > 0) await ComplaintModel.insertMany(complaintsToInsert, { ordered: false }).catch(e => console.error('Complaint migration warning:', sanitizeDbError(e.message)));

      // Migrate invoices, payments, chat messages
      const existingInvoices = db.getAllInvoices();
      for (const inv of existingInvoices) {
        await InvoiceModel.findOneAndUpdate({ invoiceNumber: inv.invoiceNumber }, inv, { upsert: true }).catch(e => console.error('Invoice migration error:', sanitizeDbError(e.message)));
      }
      const existingPayments = Array.from(db.payments.values());
      for (const pay of existingPayments) {
        await PaymentModel.findOneAndUpdate({ id: pay.id }, pay, { upsert: true }).catch(e => console.error('Payment migration error:', sanitizeDbError(e.message)));
      }
      for (const msgs of db.chatMessages.values()) {
        for (const msg of msgs) {
          await ChatMessageModel.findOneAndUpdate({ id: msg.id }, msg, { upsert: true }).catch(e => console.error('Chat migration error:', sanitizeDbError(e.message)));
        }
      }

      // Ensure completed bookings have invoices/payments
      const completedBookings = (bookingsToInsert as any[]).filter(b =>
        b.status === 'payment_completed' || b.pricing?.isFinal
      );
      for (const b of completedBookings) {
        const invNum = `INV-${b.id.replace('RR-', '')}`;
        if (!db.invoices.has(invNum)) {
          const inv = {
            invoiceNumber: invNum,
            bookingId: b.id,
            customerId: b.customerId,
            customerName: b.customerName,
            customerPhone: b.customerPhone,
            mechanicId: b.mechanicId,
            mechanicName: b.mechanicName || 'Certified Mechanic',
            mechanicWorkshop: 'Roadfix Mobile Care',
            vehicleInfo: `${b.vehicleInfo.make} ${b.vehicleInfo.model} (${b.vehicleInfo.regNo})`,
            serviceDate: b.completedAt || b.createdAt,
            breakdownSummary: b.problemDescription,
            items: [
              { description: 'Emergency Roadside Inspection & Base Callout', amount: b.pricing.baseService },
              { description: `Travel & Dispatch Fee (${b.distanceKm} km)`, amount: b.pricing.travelCharge },
              { description: 'On-site Technical Labour', amount: b.pricing.labour }
            ],
            subtotal: b.pricing.total,
            tax: Math.round(b.pricing.total * 0.18),
            total: Math.round(b.pricing.total * 1.18),
            paymentMethod: 'UPI / Digital Payment',
            paymentStatus: 'paid' as const,
            paidAt: b.completedAt || b.createdAt
          };
          await InvoiceModel.findOneAndUpdate({ invoiceNumber: inv.invoiceNumber }, inv, { upsert: true }).catch(() => {});
        }
        const payId = `pay_${b.id}`;
        if (!db.payments.has(payId)) {
          const pay = {
            id: payId,
            bookingId: b.id,
            customerId: b.customerId,
            mechanicId: b.mechanicId,
            amount: Math.round(b.pricing.total * 1.18),
            method: 'upi' as const,
            transactionRef: `RR-TXN-${b.id.replace(/[^0-9]/g, '')}`,
            status: 'success' as const,
            paidAt: b.completedAt || b.createdAt
          };
          await PaymentModel.findOneAndUpdate({ id: pay.id }, pay, { upsert: true }).catch(() => {});
        }
      }

      console.log(`✅ MongoDB seeded/migrated successfully (${usersToInsert.length} users, ${bookingsToInsert.length} bookings).`);
    } else {
      console.log(`📊 MongoDB contains ${userCount} users and ${bookingCount} bookings.`);
    }
  } catch (e: any) {
    lastMongoError = sanitizeDbError(e?.message || 'Error seeding/migrating MongoDB');
    console.error('❌ Error seeding/migrating MongoDB collections:', lastMongoError);
  }
}

// Keep alias for backward compatibility
export const seedMongoDBIfEmpty = seedOrMigrateMongoDB;
