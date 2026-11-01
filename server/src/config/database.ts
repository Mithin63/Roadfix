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
  PaymentModel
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

// Helper to mask MongoDB URI credentials for secure logging
export const maskMongoUri = (uri: string): string => {
  return uri.replace(/\/\/([^:]+):([^@]+)@/, '//$1:*****@');
};

// Setup Mongoose connection event listeners
mongoose.connection.on('connected', () => {
  isMongoConnected = true;
});

mongoose.connection.on('error', (err) => {
  isMongoConnected = false;
  console.error('❌ MongoDB connection error:', err.message);
});

mongoose.connection.on('disconnected', () => {
  isMongoConnected = false;
  console.warn('⚠️ MongoDB disconnected.');
});

export const connectMongoDB = async (): Promise<boolean> => {
  const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/roadfix';
  const masked = maskMongoUri(uri);

  try {
    mongoose.set('strictQuery', false);
    await mongoose.connect(uri, {
      serverSelectionTimeoutMS: 5000,
      connectTimeoutMS: 10000
    });

    isMongoConnected = mongoose.connection.readyState === 1;
    console.log(`\n========================================`);
    console.log(`🍃 Connected to MongoDB Atlas Database successfully!`);
    console.log(`📌 MongoDB URI: ${masked}`);
    console.log(`========================================\n`);

    // Check if initial users exist in MongoDB, if not auto-seed
    await seedMongoDBIfEmpty();

    // Hydrate application memory and persistent state from MongoDB
    await db.syncFromMongoDB();

    return true;
  } catch (err: any) {
    isMongoConnected = false;
    console.warn(`\n⚠️ MongoDB connection note: Could not reach MongoDB at ${masked} (${err.message}).`);
    console.log(`🛡️ Preserving local persistent store. Data remains accessible.`);
    console.log(`👉 Verify your MONGODB_URI in Render environment variables or server/.env.\n`);
    return false;
  }
};

export const isDatabaseConnected = (): boolean => {
  return isMongoConnected && mongoose.connection.readyState === 1;
};

// Auto-seed MongoDB with initial demo records if collections are empty
export async function seedMongoDBIfEmpty(): Promise<void> {
  try {
    const userCount = await UserModel.countDocuments();
    if (userCount === 0) {
      console.log('🌱 MongoDB is empty. Seeding initial users, mechanics, and vehicles...');

      // 1. Users with hashed passwords
      const hashedUsers = INITIAL_USERS.map(u => ({
        ...u,
        password: bcrypt.hashSync(u.password || 'password123', 10)
      }));
      await UserModel.insertMany(hashedUsers);

      // 2. Mechanic Profiles
      await MechanicProfileModel.insertMany(INITIAL_MECHANIC_PROFILES);

      // 3. Vehicles
      await VehicleModel.insertMany(INITIAL_VEHICLES);

      // 4. Bookings
      await BookingModel.insertMany(INITIAL_BOOKINGS as any);

      // 5. Reviews
      await ReviewModel.insertMany(INITIAL_REVIEWS);

      // 6. Notifications
      await NotificationModel.insertMany(INITIAL_NOTIFICATIONS);

      // 7. Maintenance Records
      await MaintenanceRecordModel.insertMany(INITIAL_MAINTENANCE_RECORDS);

      // 8. Emergency Contacts
      await EmergencyContactModel.insertMany(INITIAL_EMERGENCY_CONTACTS);

      // 9. Complaints
      await ComplaintModel.insertMany(INITIAL_COMPLAINTS);

      // 10. Initial Invoices and Payments for completed bookings
      const completedBookings = (INITIAL_BOOKINGS as any[]).filter(b =>
        b.status === 'payment_completed' || b.pricing?.isFinal
      );

      for (const b of completedBookings) {
        const inv = {
          invoiceNumber: `INV-${b.id.replace('RR-', '')}`,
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
          paymentStatus: 'paid',
          paidAt: b.completedAt || b.createdAt
        };
        await InvoiceModel.findOneAndUpdate({ invoiceNumber: inv.invoiceNumber }, inv, { upsert: true }).catch(() => {});

        const pay = {
          id: `pay_${b.id}`,
          bookingId: b.id,
          customerId: b.customerId,
          mechanicId: b.mechanicId,
          amount: Math.round(b.pricing.total * 1.18),
          method: 'upi',
          transactionRef: `RR-TXN-${b.id.replace(/[^0-9]/g, '')}`,
          status: 'success',
          paidAt: b.completedAt || b.createdAt
        };
        await PaymentModel.findOneAndUpdate({ id: pay.id }, pay, { upsert: true }).catch(() => {});
      }

      console.log(`✅ MongoDB seeded successfully with ${INITIAL_USERS.length} registered users & profiles.`);
    } else {
      console.log(`📊 Found ${userCount} registered users in MongoDB Atlas.`);
    }
  } catch (e: any) {
    console.error('❌ Error seeding MongoDB collections:', e.message || e);
  }
}
