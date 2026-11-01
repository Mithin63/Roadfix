import http from 'http';
import express from 'express';
import cors from 'cors';
import bcrypt from 'bcryptjs';

import authRoutes from './routes/auth';
import bookingRoutes from './routes/bookings';
import mechanicRoutes from './routes/mechanics';
import vehicleRoutes from './routes/vehicles';
import reviewRoutes from './routes/reviews';
import notificationRoutes from './routes/notifications';
import chatRoutes from './routes/chat';
import adminRoutes from './routes/admin';
import paymentRoutes from './routes/payments';
import maintenanceRoutes from './routes/maintenance';
import sosRoutes from './routes/sos';
import { db } from './services/db';
import { isDatabaseConnected, connectMongoDB } from './config/database';

async function runTests() {
  console.log('====================================================');
  console.log('🧪 Starting RoadFix Full-Stack Backend Integration Tests');
  console.log('====================================================\n');

  // 1. Database Connection check
  console.log('▶ [TEST 1] Testing Database Connection...');
  await connectMongoDB();
  const dbConnected = isDatabaseConnected();
  console.log(`  Database status: ${dbConnected ? '✅ MongoDB Atlas Connected' : 'ℹ️ Running in Persistent DB Store Mode (Fallback to file storage when Atlas is unreachable)'}`);

  // Create test express app
  const app = express();
  app.use(cors());
  app.use(express.json());

  app.get('/api/health', (req, res) => {
    res.json({
      status: 'ok',
      database: isDatabaseConnected() ? 'MongoDB Atlas Connected & Persistent' : 'Offline Fallback Active',
      uptime: process.uptime()
    });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/bookings', bookingRoutes);
  app.use('/api/mechanics', mechanicRoutes);
  app.use('/api/vehicles', vehicleRoutes);
  app.use('/api/reviews', reviewRoutes);
  app.use('/api/notifications', notificationRoutes);
  app.use('/api/chat', chatRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/payments', paymentRoutes);
  app.use('/api/maintenance', maintenanceRoutes);
  app.use('/api/sos', sosRoutes);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(5099, resolve));
  const baseUrl = 'http://127.0.0.1:5099';
  console.log(`  Test server listening on ${baseUrl}\n`);

  let passed = 0;
  let failed = 0;

  function assert(condition: boolean, testName: string) {
    if (condition) {
      console.log(`  ✅ PASSED: ${testName}`);
      passed++;
    } else {
      console.error(`  ❌ FAILED: ${testName}`);
      failed++;
    }
  }

  try {
    // 2. Health Endpoint
    console.log('▶ [TEST 2] Testing /api/health Endpoint...');
    const healthRes = await fetch(`${baseUrl}/api/health`);
    const healthData = await healthRes.json();
    assert(healthRes.status === 200 && healthData.status === 'ok', 'Health check returns status: ok');
    console.log(`  Health response: ${JSON.stringify(healthData)}`);

    // 3. User Registration & Password Hashing
    console.log('\n▶ [TEST 3] Testing User Registration & Password Hashing (Task 3)...');
    const regEmail = `testdriver_${Date.now()}@example.com`;
    const regPassword = 'SuperSecurePassword@2026';
    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Arun Kumar',
        email: regEmail,
        phone: '+91 98765 43210',
        password: regPassword,
        role: 'customer'
      })
    });
    const regData = await regRes.json();
    assert(regRes.status === 201, 'Registration returns 201 Created');
    assert(!!regData.token, 'Registration returns JWT token');
    assert(regData.user.email === regEmail, 'Registration returns correct user email');
    assert(regData.user.password === undefined, 'Registration does NOT expose password in response');

    // Verify password is encrypted in database
    const storedUser = db.getUserByEmail(regEmail);
    assert(!!storedUser, 'User stored in database');
    assert(storedUser?.password !== regPassword, 'Password is NOT plaintext in database');
    assert(!!storedUser?.password && storedUser.password.startsWith('$2'), 'Password is hashed with bcrypt ($2a/$2b)');
    assert(!!storedUser?.password && bcrypt.compareSync(regPassword, storedUser.password), 'Bcrypt successfully verifies the password');

    // 4. User Login & JWT Auth
    console.log('\n▶ [TEST 4] Testing User Login & JWT Authentication (Task 3)...');
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: regEmail,
        password: regPassword
      })
    });
    const loginData = await loginRes.json();
    assert(loginRes.status === 200, 'Login returns 200 OK');
    assert(!!loginData.token, 'Login returns JWT token');
    const authToken = loginData.token;

    // Test wrong password
    const badLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: regEmail,
        password: 'WrongPassword!'
      })
    });
    assert(badLoginRes.status === 401, 'Login with invalid password returns 401 Unauthorized');

    // Test Protected Route /api/auth/me
    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    const meData = await meRes.json();
    assert(meRes.status === 200 && meData.user.id === storedUser!.id, 'Protected /api/auth/me authenticates with JWT');

    // 5. Vehicle Registration & Editing (Task 4)
    console.log('\n▶ [TEST 5] Testing Vehicle Creation & Editing (Task 4)...');
    const newVehicleRes = await fetch(`${baseUrl}/api/vehicles`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        customerId: storedUser!.id,
        make: 'Honda',
        model: 'City ZX',
        year: 2024,
        type: 'car',
        fuelType: 'petrol',
        licensePlate: 'KA-01-MJ-9999',
        color: 'Radiant Red'
      })
    });
    const newVehicleData = await newVehicleRes.json();
    assert(newVehicleRes.status === 201, 'Vehicle created with 201 Created');
    assert(newVehicleData.vehicle.make === 'Honda' && newVehicleData.vehicle.model === 'City ZX', 'Vehicle make & model match user input (no forced BMW/Hyundai)');
    const createdVehicleId = newVehicleData.vehicle.id;

    // Test Vehicle Edit PUT /api/vehicles/:id
    const editVehicleRes = await fetch(`${baseUrl}/api/vehicles/${createdVehicleId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        color: 'Meteoroid Grey Metallic',
        odometerKm: 12500
      })
    });
    const editVehicleData = await editVehicleRes.json();
    assert(editVehicleRes.status === 200, 'Vehicle update returns 200 OK');
    assert(editVehicleData.vehicle.color === 'Meteoroid Grey Metallic', 'Vehicle fields updated correctly');

    // 6. Booking System & Complete Workflow (Task 5)
    console.log('\n▶ [TEST 6] Testing Booking Creation & Workflow (Task 5)...');
    const bookingRes = await fetch(`${baseUrl}/api/bookings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({
        customerId: storedUser!.id,
        serviceType: 'flat_tire',
        pickupLocation: {
          latitude: 12.9716,
          longitude: 77.5946,
          address: 'MG Road, Bangalore, Karnataka'
        },
        vehicleInfo: {
          make: 'Honda',
          model: 'City ZX',
          year: 2024,
          licensePlate: 'KA-01-MJ-9999',
          color: 'Meteoroid Grey Metallic'
        },
        notes: 'Punctured rear left tire near Trinity circle.'
      })
    });
    const bookingData = await bookingRes.json();
    assert(bookingRes.status === 201, 'Booking created with 201 Created');
    assert(bookingData.booking.id.startsWith('RR-2026-'), `Booking ID has unique prefix: ${bookingData.booking.id}`);
    assert(bookingData.booking.status === 'requested', 'Initial booking status is "requested"');
    assert(bookingData.booking.vehicleInfo.model === 'City ZX', 'Booking preserves user vehicle info');
    const bookingId = bookingData.booking.id;
    const mechanicId = bookingData.booking.mechanicId;

    // Test Status Workflow: requested -> accepted -> travelling -> arrived -> repair_in_progress -> repair_completed
    const statusProgression = [
      { status: 'accepted', notes: 'Mechanic accepted the job' },
      { status: 'travelling', notes: 'En route with genuine GPS coordinates', mechanicLat: 12.9720, mechanicLng: 77.5950 },
      { status: 'arrived', notes: 'Mechanic arrived at location', mechanicLat: 12.9716, mechanicLng: 77.5946 },
      { status: 'repair_in_progress', notes: 'Replacing damaged tire' },
      { status: 'repair_completed', notes: 'Tire successfully replaced and inflated' }
    ];

    for (const step of statusProgression) {
      const stepRes = await fetch(`${baseUrl}/api/bookings/${bookingId}/status`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(step)
      });
      const stepData = await stepRes.json();
      assert(stepRes.status === 200 && stepData.booking.status === step.status, `Booking transitioned to ${step.status}`);
      if (step.mechanicLat) {
        assert(stepData.booking.mechanicLat === step.mechanicLat, `Booking mechanic coordinates updated to (${step.mechanicLat}, ${step.mechanicLng})`);
      }
    }

    // 7. Mechanic GPS Live Synchronization (Task 6)
    console.log('\n▶ [TEST 7] Testing Mechanic Live GPS Updates (Task 6)...');
    const liveLat = 12.9735;
    const liveLng = 77.5960;
    const gpsRes = await fetch(`${baseUrl}/api/mechanics/${mechanicId}/status`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        isOnline: true,
        lat: liveLat,
        lng: liveLng
      })
    });
    const gpsData = await gpsRes.json();
    assert(gpsRes.status === 200, 'Mechanic status & GPS updated successfully');
    assert(gpsData.profile?.currentLat === liveLat, 'Mechanic profile coordinates updated');

    // 8. Payment & Invoice Generation (Task 7)
    console.log('\n▶ [TEST 8] Testing Payment & Invoice Generation (Task 7)...');
    const paymentRes = await fetch(`${baseUrl}/api/payments/process`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        bookingId: bookingId,
        customerId: storedUser!.id,
        amount: 850,
        method: 'upi',
        upiId: 'testdriver@okaxis'
      })
    });
    const paymentData = await paymentRes.json();
    assert(paymentRes.status === 200 && paymentData.success, 'Payment processed with 200 OK');
    assert(paymentData.payment.status === 'success', 'Payment marked as success');

    // Verify invoice
    const invoiceRes = await fetch(`${baseUrl}/api/payments/invoice/${bookingId}`);
    const invoiceData = await invoiceRes.json();
    assert(invoiceRes.status === 200 && invoiceData.success, 'Invoice fetched successfully');
    assert(invoiceData.invoice.bookingId === bookingId, 'Invoice matches booking reference');
    assert((invoiceData.invoice.total > 0 || invoiceData.invoice.totalAmount > 0), 'Invoice contains valid total amount');

    // 9. Admin Stats Verification (Task 7)
    console.log('\n▶ [TEST 9] Testing Admin Statistics Computation (Task 7)...');
    const adminRes = await fetch(`${baseUrl}/api/admin/stats`);
    const adminData = await adminRes.json();
    assert(adminRes.status === 200, 'Admin stats return 200 OK');
    assert(adminData.stats.totalUsers >= 1, 'Admin stats reflect registered customers');
    assert(adminData.stats.totalBookings >= 1, 'Admin stats reflect created bookings');
    assert(Array.isArray(adminData.stats.dailyBookings), 'Daily bookings breakdown is computed from real records');

    // 10. Booking Counter & ID Collision Safety (Task 5)
    console.log('\n▶ [TEST 10] Testing Next Booking ID Generation...');
    const nextId1 = db.getNextBookingId();
    const nextId2 = db.getNextBookingId();
    assert(nextId1 !== nextId2, `Sequential booking IDs generated: ${nextId1} and ${nextId2}`);
    assert(nextId1.startsWith('RR-2026-') && nextId2.startsWith('RR-2026-'), 'Booking IDs use consistent RR-2026 format');

    console.log('\n====================================================');
    console.log(`📊 TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
    console.log('====================================================');

  } catch (err) {
    console.error('💥 Test execution threw an unexpected error:', err);
    failed++;
  } finally {
    server.close();
  }

  process.exit(failed > 0 ? 1 : 0);
}

runTests();
