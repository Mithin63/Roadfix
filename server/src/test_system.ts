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
import complaintRoutes from './routes/complaints';
import { db, computeInvoiceTotals } from './services/db';
import { isDatabaseConnected, connectMongoDB, getDatabaseStatus } from './config/database';
import { generateToken, assertJwtSecretConfigured } from './middleware/auth';
import { clearRateLimiter } from './middleware/rateLimit';
import {
  calculateRouteAndEta,
  getGpsFreshnessStatus,
  validateAddressMatchesCoordinates
} from './services/routingService';

async function runTests() {
  console.log('====================================================');
  console.log('🧪 Starting RoadFix Full-Stack & Research-Audit Tests');
  console.log('====================================================\n');

  // Snapshot mechanic online states so tests leave fleet clean
  const originalOnlineMap = new Map<string, boolean>();
  for (const m of db.getAllMechanics()) {
    originalOnlineMap.set(m.id, m.profile.isOnline);
  }

  // 1. Database Connection check (handles disconnected / failed DB gracefully)
  console.log('▶ [TEST 1] Testing Database Connection & Failure Reporting...');
  await connectMongoDB();
  const dbConnected = isDatabaseConnected();
  const dbStatus = getDatabaseStatus();
  console.log(`  Database status: ${dbConnected ? '✅ MongoDB Connected' : '⚠️ Disconnected (Temporary Local Fallback)'}`);

  // Create test express app matching production routes
  const app = express();
  app.use(cors());
  app.use(express.json());

  app.get('/api/health', (_req, res) => {
    const st = getDatabaseStatus();
    res.json({
      status: 'ok',
      database: st.mongoConnected ? 'MongoDB Connected & Persistent' : 'Temporary Local JSON Fallback (MongoDB Disconnected)',
      mongoConnected: st.mongoConnected,
      persistenceMode: st.persistenceMode,
      isPermanent: st.isPermanent,
      warning: st.warning,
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
  app.use('/api/complaints', complaintRoutes);

  // Mock OSRM routing server for accurate road routing vs outage fallback tests
  const mockOsrmApp = express();
  mockOsrmApp.get('/route/v1/driving/*', (_req, res) => {
    res.json({
      code: 'Ok',
      routes: [
        {
          distance: 4800, // 4.8 km road distance
          duration: 720,  // 12 min travel duration
          geometry: {
            type: 'LineString',
            coordinates: [
              [72.8350, 19.0570],
              [72.8420, 19.0620],
              [72.8510, 19.0680]
            ]
          }
        }
      ]
    });
  });

  const server = http.createServer(app);
  const mockOsrmServer = http.createServer(mockOsrmApp);
  await new Promise<void>((resolve) => server.listen(5099, resolve));
  await new Promise<void>((resolve) => mockOsrmServer.listen(5101, resolve));

  const baseUrl = 'http://127.0.0.1:5099';
  const mockOsrmUrl = 'http://127.0.0.1:5101/route/v1/driving';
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
    // 2. Health Endpoint & DB Failure Truthfulness
    console.log('▶ [TEST 2] Testing /api/health & DB Failure Reporting...');
    const healthRes = await fetch(`${baseUrl}/api/health`);
    const healthData: any = await healthRes.json();
    assert(healthRes.status === 200 && healthData.status === 'ok', 'Health check returns status: ok');
    if (!dbConnected) {
      assert(
        ['development_local_fallback', 'unavailable_strict'].includes(healthData.persistenceMode) &&
          healthData.isPermanent === false,
        'Health truthfully reports local fallback when MongoDB is disconnected'
      );
      assert(Boolean(healthData.warning) && !JSON.stringify(healthData).includes('@'), 'Health exposes clear warning without leaking DB credentials');
    } else {
      assert(healthData.persistenceMode === 'mongodb' && healthData.isPermanent === true, 'Health confirms MongoDB persistence');
    }

    // 3. User Registration, Password Hashing & Security
    console.log('\n▶ [TEST 3] Testing Registration, Hashing & Duplicate Email Protection...');
    const ts = Date.now();
    const uniqPhone = (prefix: string) => `+91 ${prefix}${String(ts).slice(-7)}7`;
    const regPhone = uniqPhone('91');
    const regEmail = `testdriver_${ts}@example.com`;
    const regPassword = 'SuperSecurePassword@2026';
    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Arun Kumar',
        email: regEmail,
        phone: regPhone,
        password: regPassword,
        role: 'customer',
        lat: 19.0596,
        lng: 72.8295
      })
    });
    const regData: any = await regRes.json();
    assert(regRes.status === 201, 'Registration returns 201 Created');
    assert(!!regData.token, 'Registration returns JWT token');
    assert(regData.user.password === undefined, 'Registration does NOT expose password in response');

    // Duplicate registration attempt must NOT overwrite existing password
    const dupRegRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Attacker',
        email: regEmail,
        phone: uniqPhone('99'),
        password: 'HijackedPassword',
        role: 'customer'
      })
    });
    assert(dupRegRes.status === 409, 'Duplicate registration returns 409 Conflict (no account takeover)');

    // Duplicate phone registration attempt must return 409 DUPLICATE_PHONE
    const dupPhoneRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Duplicate Phone User',
        email: `dupphone_${ts}@example.com`,
        phone: regPhone.replace(/\s+/g, ''),
        password: 'SomePassword@123',
        role: 'customer'
      })
    });
    const dupPhoneData: any = await dupPhoneRes.json();
    assert(dupPhoneRes.status === 409 && dupPhoneData.code === 'DUPLICATE_PHONE', 'Duplicate phone registration rejected with 409 DUPLICATE_PHONE');

    const storedUser = db.getUserByEmail(regEmail);
    assert(!!storedUser && storedUser.password !== regPassword && storedUser.password!.startsWith('$2'), 'Password hashed with bcrypt in DB');
    assert(bcrypt.compareSync(regPassword, storedUser!.password!), 'Bcrypt verifies original password');

    // Second customer for unauthorized cross-customer tests
    const cust2Email = `otherdriver_${ts}@example.com`;
    const cust2Res = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Other Driver',
        email: cust2Email,
        phone: uniqPhone('92'),
        password: 'OtherPassword@123',
        role: 'customer'
      })
    });
    const cust2Data: any = await cust2Res.json();
    const cust2Token = cust2Data.token;

    // 4. Login, JWT Auth, Reset-Password Guard & Spoofed Header Rejection
    console.log('\n▶ [TEST 4] Testing Login, Reset-Password Verification & Auth Bypass Rejection...');
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: regEmail, password: regPassword })
    });
    const loginData: any = await loginRes.json();
    assert(loginRes.status === 200 && !!loginData.token, 'Login returns 200 OK with JWT');
    const authToken = loginData.token;

    const badLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: regEmail, password: 'WrongPassword!' })
    });
    assert(badLoginRes.status === 401, 'Invalid password returns 401');

    // Spoofed x-user-id without valid JWT must be rejected
    const spoofRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { 'x-user-id': 'admin-1' }
    });
    assert(spoofRes.status === 401, 'Spoofed x-user-id header without JWT is rejected (401)');

    // Reset password without matching phone AND non-existent email must return identical uniform response (no account enumeration)
    const badResetRes = await fetch(`${baseUrl}/api/auth/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: regEmail, phone: '0000', newPassword: 'NewPass123' })
    });
    const badResetData: any = await badResetRes.json();
    const unknownResetRes = await fetch(`${baseUrl}/api/auth/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: `nonexistent_${ts}@example.com`, phone: '0000', newPassword: 'NewPass123' })
    });
    const unknownResetData: any = await unknownResetRes.json();
    assert(
      badResetRes.status === 400 &&
        unknownResetRes.status === 400 &&
        badResetData.message === unknownResetData.message,
      'Password reset returns uniform response for wrong phone and unknown email (no account enumeration)'
    );

    // Invalid JWT rejected with 401
    const invalidJwtRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: 'Bearer invalid.jwt.token' }
    });
    assert(invalidJwtRes.status === 401, 'Invalid JWT token rejected with 401');

    // Missing/weak JWT_SECRET in production must fail fast
    const prevNodeEnv = process.env.NODE_ENV;
    const prevJwtSecret = process.env.JWT_SECRET;
    process.env.NODE_ENV = 'production';
    delete process.env.JWT_SECRET;
    let jwtFailedFast = false;
    try {
      assertJwtSecretConfigured();
    } catch {
      jwtFailedFast = true;
    }
    assert(jwtFailedFast, 'Missing JWT_SECRET in production throws fail-fast error');

    // Missing MONGODB_URI in production must fail fast (no silent JSON fallback)
    const prevMongoUri = process.env.MONGODB_URI;
    delete process.env.MONGODB_URI;
    let mongoFailedFast = false;
    try {
      await connectMongoDB();
    } catch {
      mongoFailedFast = true;
    }
    assert(mongoFailedFast, 'Missing MONGODB_URI in production throws fail-fast error (no silent JSON fallback)');

    // Restore env
    process.env.NODE_ENV = prevNodeEnv;
    if (prevJwtSecret !== undefined) process.env.JWT_SECRET = prevJwtSecret;
    else delete process.env.JWT_SECRET;
    if (prevMongoUri !== undefined) process.env.MONGODB_URI = prevMongoUri;
    else delete process.env.MONGODB_URI;

    // Login rate limiting test (5 failed attempts -> 6th returns 429)
    const rateEmail = `ratelimit_${ts}@example.com`;
    for (let i = 0; i < 5; i++) {
      await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: rateEmail, password: 'wrong' })
      });
    }
    const rateLimitedRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: rateEmail, password: 'wrong' })
    });
    assert(rateLimitedRes.status === 429, 'Login endpoint enforces rate limiting (429 after 5 attempts)');
    clearRateLimiter('auth-login');

    // 5. GPS Disabled & Invalid Coordinates Validation
    console.log('\n▶ [TEST 5] Testing GPS Disabled & Invalid Coordinate Validation...');
    const missingGpsRes = await fetch(`${baseUrl}/api/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ serviceType: 'flat_tyre', customerAddress: 'Somewhere' })
    });
    assert(missingGpsRes.status === 400, 'Booking with missing GPS coordinates (GPS disabled) rejected (400)');

    const badCoordsCases = [
      { lat: 0, lng: 0 },
      { lat: 95, lng: 72.8 },
      { lat: 19.05, lng: 200 },
      { lat: 'not-a-number', lng: 72.8 }
    ];
    for (const c of badCoordsCases) {
      const badRes = await fetch(`${baseUrl}/api/mechanics/match`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
        body: JSON.stringify({ customerLat: c.lat, customerLng: c.lng, vehicleType: 'car', problemType: 'flat_tyre', requiredEquipment: [] })
      });
      assert(badRes.status === 400, `Invalid coordinates (${c.lat}, ${c.lng}) rejected with 400`);
    }

    // 6. Vehicle Creation, Editing & Ownership
    console.log('\n▶ [TEST 6] Testing Vehicle Creation, Editing & Ownership...');
    const newVehicleRes = await fetch(`${baseUrl}/api/vehicles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        make: 'Honda',
        model: 'City ZX',
        year: 2024,
        type: 'car',
        fuelType: 'petrol',
        licensePlate: 'KA-01-MJ-9999',
        color: 'Radiant Red'
      })
    });
    const newVehicleData: any = await newVehicleRes.json();
    assert(newVehicleRes.status === 201 && newVehicleData.vehicle.make === 'Honda', 'Vehicle created cleanly');
    const createdVehicleId = newVehicleData.vehicle.id;

    const unauthVehEdit = await fetch(`${baseUrl}/api/vehicles/${createdVehicleId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cust2Token}` },
      body: JSON.stringify({ color: 'Stolen' })
    });
    assert(unauthVehEdit.status === 403, 'Cross-customer vehicle edit rejected with 403 Forbidden');

    // 7. Smart K-NN Mechanic Matching, Missing Equipment & No-Mechanic Fallback
    console.log('\n▶ [TEST 7] Testing K-NN Matching, Missing Equipment & No-Mechanic Fallback...');
    const matchRes = await fetch(`${baseUrl}/api/mechanics/match`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        customerLat: 19.0596,
        customerLng: 72.8295,
        vehicleType: 'car',
        problemType: 'flat_tyre',
        requiredEquipment: ['Hydraulic Jack', 'Air Compressor', 'NonExistent Quantum Wrench']
      })
    });
    const matchData: any = await matchRes.json();
    assert(matchRes.status === 200 && Array.isArray(matchData.matches) && matchData.matches.length > 0, 'K-NN matcher returns ranked mechanics');
    const topMatch = matchData.matches[0];
    assert(Array.isArray(topMatch.missingEquipment) && topMatch.missingEquipment.includes('NonExistent Quantum Wrench'), 'Matcher flags missing equipment accurately');
    assert(topMatch.straightLineDistanceKm !== undefined && topMatch.roadDistanceKm !== undefined, 'Matcher distinguishes straight-line and road distance');

    // Password hashes must NEVER appear on /api/mechanics
    const listMechRes = await fetch(`${baseUrl}/api/mechanics`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    const listMechData: any = await listMechRes.json();
    assert(listMechData.mechanics.every((m: any) => m.password === undefined), 'GET /api/mechanics strips all password hashes');

    // Simulate all mechanics offline -> No mechanic available fallback
    for (const m of db.getAllMechanics()) {
      await db.updateMechanicProfile(m.id, { isOnline: false });
    }
    const noMechRes = await fetch(`${baseUrl}/api/mechanics/match`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        customerLat: 19.0596,
        customerLng: 72.8295,
        vehicleType: 'car',
        problemType: 'flat_tyre',
        requiredEquipment: ['Hydraulic Jack']
      })
    });
    const noMechData: any = await noMechRes.json();
    assert(noMechRes.status === 200 && noMechData.matches.length === 0 && noMechData.fallbackApplied === true, 'No-mechanic-available returns structured fallback guidance');

    const noMechBookingRes = await fetch(`${baseUrl}/api/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        vehicleId: createdVehicleId,
        serviceType: 'flat_tyre',
        pickupLocation: { latitude: 19.0596, longitude: 72.8295, address: 'Bandra West, Mumbai' }
      })
    });
    assert(noMechBookingRes.status === 409, 'Auto-allocation booking fails cleanly with 409 when no mechanic is available');

    // Restore online states
    for (const [mId, wasOnline] of originalOnlineMap.entries()) {
      await db.updateMechanicProfile(mId, { isOnline: wasOnline });
    }

    // 8. Booking Creation, Duplicate Guard, Busy Mechanic & Conflicting Assignment
    console.log('\n▶ [TEST 8] Testing Booking Creation, Duplicate Guard & Busy Mechanic Prevention...');
    // Strict DB persistence failure test when MongoDB is disconnected
    if (!dbConnected) {
      process.env.STRICT_MONGO_PERSISTENCE = 'true';
      const strictFailRes = await fetch(`${baseUrl}/api/bookings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
        body: JSON.stringify({
          vehicleId: createdVehicleId,
          serviceType: 'flat_tyre',
          pickupLocation: { latitude: 19.0596, longitude: 72.8295, address: 'Hill Road, Bandra West, Mumbai' }
        })
      });
      assert(strictFailRes.status === 503, 'Strict persistence returns 503 when MongoDB is unavailable (never falsely claims saved)');
      delete process.env.STRICT_MONGO_PERSISTENCE;
    }

    const bookingRes = await fetch(`${baseUrl}/api/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        vehicleId: createdVehicleId,
        serviceType: 'flat_tyre',
        pickupLocation: { latitude: 19.0596, longitude: 72.8295, address: 'Hill Road, Bandra West, Mumbai' },
        aiDiagnosis: {
          id: 'diag-test',
          problemType: 'flat_tyre',
          problemTitle: 'Flat Tyre on Honda City',
          possibleCauses: ['Puncture'],
          severity: 'medium',
          recommendedService: 'Puncture Repair',
          requiredEquipment: ['Hydraulic Jack', 'Air Compressor'],
          estimatedCost: { baseService: 120, travel: 50, labour: 180, parts: 0, totalMin: 350, totalMax: 450 },
          estimatedTimeMinutes: 25,
          safeChecks: ['Hazard lights on'],
          disclaimer: 'Test'
        },
        notes: 'Punctured rear left tire.'
      })
    });
    const bookingData: any = await bookingRes.json();
    assert(bookingRes.status === 201 && bookingData.booking.status === 'requested', 'Booking created with status "requested"');
    const bookingId = bookingData.booking.id;
    const assignedMechId = bookingData.booking.mechanicId;
    const mechUser = db.getUser(assignedMechId)!;
    const mechToken = generateToken({ id: mechUser.id, email: mechUser.email, role: mechUser.role });

    // Duplicate booking request for same customer & vehicle
    const dupBookingRes = await fetch(`${baseUrl}/api/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        vehicleId: createdVehicleId,
        serviceType: 'flat_tyre',
        pickupLocation: { latitude: 19.0596, longitude: 72.8295, address: 'Hill Road, Bandra West, Mumbai' }
      })
    });
    assert(dupBookingRes.status === 409, 'Duplicate active booking request rejected with 409');

    // Mechanic accepts booking -> now BUSY
    const acceptRes = await fetch(`${baseUrl}/api/bookings/${bookingId}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mechToken}` },
      body: JSON.stringify({ status: 'accepted', note: 'Mechanic accepted' })
    });
    assert(acceptRes.status === 200 && (await acceptRes.json() as any).booking.status === 'accepted', 'Mechanic accepted booking');

    // Second customer tries to book the busy mechanic explicitly -> 409 MECHANIC_BUSY
    const busyBookRes = await fetch(`${baseUrl}/api/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cust2Token}` },
      body: JSON.stringify({
        mechanicId: assignedMechId,
        serviceType: 'battery_dead',
        pickupLocation: { latitude: 19.0600, longitude: 72.8300, address: 'Bandra Reclamation, Mumbai' }
      })
    });
    assert(busyBookRes.status === 409, 'Booking an already busy mechanic is rejected with 409 MECHANIC_BUSY');

    // 9. Unauthorized Booking Access & RBAC Checks
    console.log('\n▶ [TEST 9] Testing Unauthorized Booking Access & RBAC...');
    const noAuthGet = await fetch(`${baseUrl}/api/bookings/${bookingId}`);
    assert(noAuthGet.status === 401, 'Unauthenticated GET /api/bookings/:id rejected (401)');

    const crossCustGet = await fetch(`${baseUrl}/api/bookings/${bookingId}`, {
      headers: { Authorization: `Bearer ${cust2Token}` }
    });
    assert(crossCustGet.status === 403, 'Other customer GET /api/bookings/:id rejected (403)');

    const custStatusUpdate = await fetch(`${baseUrl}/api/bookings/${bookingId}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ status: 'completed' })
    });
    assert(custStatusUpdate.status === 403, 'Customer trying to mark repair completed rejected (403)');

    const nonAdminStats = await fetch(`${baseUrl}/api/admin/stats`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert(nonAdminStats.status === 403, 'Non-admin accessing /api/admin/stats rejected (403)');

    // Reject review and payment on incomplete booking
    const earlyReviewRes = await fetch(`${baseUrl}/api/reviews`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ bookingId, overallRating: 5, comment: 'Too early' })
    });
    assert(earlyReviewRes.status === 400, 'Review before booking completion rejected (400)');

    const earlyPayRes = await fetch(`${baseUrl}/api/payments/process`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ bookingId, amount: 100, method: 'upi' })
    });
    assert(earlyPayRes.status === 400, 'Payment before booking completion rejected (400)');

    // 10. Equipment Confirmation & Booking State Machine Validation
    console.log('\n▶ [TEST 10] Testing Equipment Checklist & Workflow Transition Validation...');
    const dispatchWithoutConfirmRes = await fetch(`${baseUrl}/api/bookings/${bookingId}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mechToken}` },
      body: JSON.stringify({ status: 'en_route', mechanicLat: 19.0580, mechanicLng: 72.8330 })
    });
    const dispatchWithoutConfirmData: any = await dispatchWithoutConfirmRes.json();
    assert(
      dispatchWithoutConfirmRes.status === 400 && dispatchWithoutConfirmData.code === 'EQUIPMENT_NOT_CONFIRMED',
      'Dispatch (en_route) without equipment confirmation is rejected on backend (400 EQUIPMENT_NOT_CONFIRMED)'
    );

    const incompleteInlineDispatch = await fetch(`${baseUrl}/api/bookings/${bookingId}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mechToken}` },
      body: JSON.stringify({ status: 'travelling', confirmedEquipment: ['Hydraulic Jack'] })
    });
    assert(
      incompleteInlineDispatch.status === 400,
      'Dispatch (travelling) with incomplete inline equipment array is rejected (400)'
    );

    const unconfirmedEquip = await fetch(`${baseUrl}/api/bookings/${bookingId}/confirm-equipment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mechToken}` },
      body: JSON.stringify({ confirmedItems: ['Hydraulic Jack'], acknowledgeMissing: false })
    });
    assert(unconfirmedEquip.status === 400, 'Missing unconfirmed equipment rejected before dispatch (400)');

    const confirmEquip = await fetch(`${baseUrl}/api/bookings/${bookingId}/confirm-equipment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mechToken}` },
      body: JSON.stringify({ confirmedItems: ['Hydraulic Jack', 'Air Compressor'] })
    });
    assert(confirmEquip.status === 200 && (await confirmEquip.json() as any).booking.equipmentConfirmed === true, 'Equipment checklist confirmed and persisted');

    // Invalid jump: accepted -> completed directly should fail
    const invalidJumpRes = await fetch(`${baseUrl}/api/bookings/${bookingId}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mechToken}` },
      body: JSON.stringify({ status: 'completed' })
    });
    assert(invalidJumpRes.status === 400, 'Invalid status transition (accepted -> completed) rejected (400)');

    // Valid canonical workflow: accepted -> en_route (test live GPS + disconnect mid-trip) -> arrived -> in_progress -> completed
    const enRouteRes = await fetch(`${baseUrl}/api/bookings/${bookingId}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mechToken}` },
      body: JSON.stringify({ status: 'en_route', mechanicLat: 19.0580, mechanicLng: 72.8330 })
    });
    const enRouteData: any = await enRouteRes.json();
    assert(enRouteRes.status === 200 && enRouteData.booking.status === 'en_route', 'Booking transitioned cleanly to "en_route"');

    // 11. Mechanic Live GPS, Stale/Disconnected GPS & Routing Service / Fallback (while en_route!)
    console.log('\n▶ [TEST 11] Testing Mechanic GPS Disconnect, Stale Detection & Routing Service/Outage...');
    const liveGpsRes = await fetch(`${baseUrl}/api/mechanics/${assignedMechId}/status`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mechToken}` },
      body: JSON.stringify({ isOnline: true, lat: 19.0575, lng: 72.8320, accuracy: 18 })
    });
    const liveGpsData: any = await liveGpsRes.json();
    assert(liveGpsRes.status === 200 && liveGpsData.profile.gpsStatus === 'live' && Boolean(liveGpsData.profile.lastLocationUpdatedAt), 'Timestamped mechanic GPS update sets gpsStatus=live');

    // Disconnected GPS signal mid-trip
    await fetch(`${baseUrl}/api/mechanics/${assignedMechId}/status`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mechToken}` },
      body: JSON.stringify({ isOnline: true, gpsDisconnected: true })
    });
    const discCheckRes = await fetch(`${baseUrl}/api/bookings/${bookingId}`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    const discCheckData: any = await discCheckRes.json();
    assert(discCheckData.booking.mechanicGpsStatus === 'disconnected', 'Active en_route booking surfaces disconnected mechanic GPS status');

    // Resume live GPS and finish remaining workflow steps
    await fetch(`${baseUrl}/api/mechanics/${assignedMechId}/status`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mechToken}` },
      body: JSON.stringify({ isOnline: true, lat: 19.0592, lng: 72.8300, accuracy: 12 })
    });

    for (const step of [
      { status: 'arrived', mechanicLat: 19.0596, mechanicLng: 72.8295 },
      { status: 'in_progress' },
      { status: 'completed' }
    ]) {
      const sRes = await fetch(`${baseUrl}/api/bookings/${bookingId}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mechToken}` },
        body: JSON.stringify(step)
      });
      const sData: any = await sRes.json();
      assert(sRes.status === 200 && sData.booking.status === step.status, `Booking transitioned cleanly to "${step.status}"`);
    }

    // Stale GPS timestamp check (>2m ago -> stale, >6m ago -> disconnected)
    const fiveMinAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    const tenMinAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    assert(getGpsFreshnessStatus(fiveMinAgo) === 'stale', 'GPS update 5 mins ago is detected as stale');
    assert(getGpsFreshnessStatus(tenMinAgo) === 'disconnected', 'GPS update 10 mins ago is detected as disconnected');

    // Routing service enabled (mock OSRM) vs unreachable routing service (internet outage fallback)
    process.env.ROUTING_API_URL = mockOsrmUrl;
    const osrmRoute = await calculateRouteAndEta(19.0570, 72.8350, 19.0680, 72.8510);
    assert(osrmRoute.distanceSource === 'routing_service' && osrmRoute.roadDistanceKm === 4.8 && Array.isArray(osrmRoute.routeGeometry), 'Routing service computes road distance, ETA & polyline');

    process.env.ROUTING_API_URL = 'http://127.0.0.1:59999/unreachable';
    const fallbackRoute = await calculateRouteAndEta(19.0570, 72.8350, 19.0680, 72.8510);
    assert(fallbackRoute.distanceSource === 'haversine_estimate' && fallbackRoute.roadDistanceKm > fallbackRoute.straightLineDistanceKm && Boolean(fallbackRoute.routingError), 'Routing outage falls back gracefully to Haversine road-factor estimate');
    delete process.env.ROUTING_API_URL;
    process.env.OSRM_BASE_URL = mockOsrmUrl;
    const osrmBaseRoute = await calculateRouteAndEta(19.0570, 72.8350, 19.0680, 72.8510);
    assert(osrmBaseRoute.distanceSource === 'routing_service' && osrmBaseRoute.roadDistanceKm === 4.8, 'OSRM_BASE_URL routing service fallback variable also works');
    delete process.env.OSRM_BASE_URL;

    // 12. Authoritative GST Payment, Invoice, Review Validation, Admin Stats & Restart Persistence
    console.log('\n▶ [TEST 12] Testing GST Payment Truth, Review Attribution/Validation & Restart Persistence...');

    // Review cannot be submitted before payment/completion? Here booking is 'completed', so test invalid rating & mismatched mechanic first!
    const badRatingRes = await fetch(`${baseUrl}/api/reviews`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ bookingId, overallRating: 6, comment: 'Invalid 6-star rating' })
    });
    assert(badRatingRes.status === 400, 'Invalid rating (6 stars) rejected with 400');

    const zeroRatingRes = await fetch(`${baseUrl}/api/reviews`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ bookingId, overallRating: 0, comment: 'Invalid 0-star rating' })
    });
    assert(zeroRatingRes.status === 400, 'Invalid rating (0 stars) rejected with 400');

    // Authoritative GST payment quote & tampered amount rejection
    const quoteRes = await fetch(`${baseUrl}/api/payments/quote/${bookingId}`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    const quoteData: any = await quoteRes.json();
    const currentBooking = db.getBooking(bookingId)!;
    const expectedTotals = computeInvoiceTotals(currentBooking.pricing);
    assert(quoteRes.status === 200 && quoteData.total === expectedTotals.total, 'Payment quote matches backend GST-inclusive calculation');

    const tamperedPayRes = await fetch(`${baseUrl}/api/payments/process`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ bookingId, amount: 1, method: 'upi', upiId: 'arun@okaxis' })
    });
    assert(tamperedPayRes.status === 400, 'Tampered client payment amount (₹1) rejected with 400 AMOUNT_MISMATCH');

    const preTaxPayRes = await fetch(`${baseUrl}/api/payments/process`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ bookingId, amount: expectedTotals.subtotal, method: 'upi', upiId: 'arun@okaxis' })
    });
    assert(preTaxPayRes.status === 400, 'Pre-GST subtotal payment amount rejected with 400 AMOUNT_MISMATCH');

    // Reject negative pricing before payment
    const negPricingRes = await fetch(`${baseUrl}/api/bookings/${bookingId}/pricing`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mechToken}` },
      body: JSON.stringify({ labour: -50 })
    });
    assert(negPricingRes.status === 400, 'Negative pricing update rejected with 400');

    const payRes = await fetch(`${baseUrl}/api/payments/process`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ bookingId, amount: expectedTotals.total, method: 'upi', upiId: 'arun@okaxis' })
    });
    const payData: any = await payRes.json();
    assert(payRes.status === 200 && payData.payment.status === 'success', 'Payment succeeded with authoritative GST-inclusive amount');
    assert(payData.payment.amount === payData.invoice.total && payData.invoice.total === expectedTotals.subtotal + expectedTotals.tax, 'Payment amount and invoice GST-inclusive total match exactly');

    // Reject post-payment pricing and spare-part mutations
    const postPayPriceRes = await fetch(`${baseUrl}/api/bookings/${bookingId}/pricing`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mechToken}` },
      body: JSON.stringify({ labour: 999 })
    });
    assert(postPayPriceRes.status === 400, 'Pricing mutation after payment_completed rejected with 400');

    const dupPayRes = await fetch(`${baseUrl}/api/payments/process`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ bookingId, amount: expectedTotals.total, method: 'upi' })
    });
    assert(dupPayRes.status === 409, 'Duplicate payment rejected with 409 DUPLICATE_PAYMENT');

    const invRes = await fetch(`${baseUrl}/api/payments/invoice/${bookingId}`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    assert(invRes.status === 200 && (await invRes.json() as any).invoice.bookingId === bookingId, 'Invoice retrieved for booking');

    // Review attribution: omit mechanicId -> backend assigns actual booking.mechanicId (never hardcoded mech-1)
    const wrongMechRevRes = await fetch(`${baseUrl}/api/reviews`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ bookingId, mechanicId: 'mech-wrong-id', overallRating: 5, comment: 'Wrong mech test' })
    });
    assert(wrongMechRevRes.status === 400, 'Review with mismatched mechanicId rejected with 400');

    const validRevRes = await fetch(`${baseUrl}/api/reviews`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        bookingId,
        overallRating: 5,
        responseTimeRating: 5,
        professionalismRating: 5,
        repairQualityRating: 5,
        pricingTransparencyRating: 5,
        comment: 'Great service!'
      })
    });
    const validRevData: any = await validRevRes.json();
    assert(validRevRes.status === 201 && validRevData.review.mechanicId === assignedMechId, `Review attributed to actual assigned mechanic (${assignedMechId})`);

    const dupRevRes = await fetch(`${baseUrl}/api/reviews`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ bookingId, overallRating: 4, comment: 'Duplicate review attempt' })
    });
    assert(dupRevRes.status === 409, 'Duplicate review for same booking rejected with 409 DUPLICATE_REVIEW');

    // Admin stats with real admin JWT
    const adminUser = db.getUser('admin-1')!;
    const adminToken = generateToken({ id: adminUser.id, email: adminUser.email, role: adminUser.role });
    const adminStatsRes = await fetch(`${baseUrl}/api/admin/stats`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    const adminStatsData: any = await adminStatsRes.json();
    assert(adminStatsRes.status === 200 && adminStatsData.stats.totalBookings >= 1, 'Admin stats work with admin JWT');

    const adminUsersRes = await fetch(`${baseUrl}/api/admin/users`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    const adminUsersData: any = await adminUsersRes.json();
    assert(adminUsersData.users.every((u: any) => u.password === undefined), 'Admin users endpoint strips password hashes');

    // 13. Phase 2: Address vs Coordinate Validation, Registration Without Fallback GPS, Vehicle & Radius Enforcement
    console.log('\n▶ [TEST 13] Testing Address-Coordinate Validation, No Fallback GPS & Compatibility/Radius Enforcement...');
    const mismatchAddrRes = await fetch(`${baseUrl}/api/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cust2Token}` },
      body: JSON.stringify({
        customerLat: 19.0596,
        customerLng: 72.8295,
        customerAddress: 'Connaught Place, New Delhi'
      })
    });
    const mismatchAddrData: any = await mismatchAddrRes.json();
    assert(
      mismatchAddrRes.status === 400 && mismatchAddrData.code === 'LOCATION_ADDRESS_MISMATCH',
      'Mismatched address city vs GPS coordinates is rejected with 400 LOCATION_ADDRESS_MISMATCH'
    );

    const editedPinDriftRes = await validateAddressMatchesCoordinates(
      'Some edited street address',
      19.0596,
      72.8295,
      { verifiedLat: 28.6139, verifiedLng: 77.2090 }
    );
    assert(!editedPinDriftRes.valid, 'Drifted verifiedLat/Lng vs submitted coordinates fails validation cleanly');

    // Registration without GPS omits fallback Mumbai coordinates
    const noGpsRegEmail = `nogps_${ts}@example.com`;
    const noGpsRegRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'No GPS User',
        email: noGpsRegEmail,
        phone: uniqPhone('93'),
        password: 'Password123',
        role: 'customer'
      })
    });
    const noGpsRegData: any = await noGpsRegRes.json();
    assert(
      noGpsRegRes.status === 201 && noGpsRegData.user.lat === undefined && noGpsRegData.user.lng === undefined,
      'Registration without GPS does NOT inject fallback Mumbai coordinates'
    );

    // Registration with invalid (0,0) coordinates rejected
    const zeroGpsRegRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Bad GPS User',
        email: `badgps_${ts}@example.com`,
        phone: uniqPhone('94'),
        password: 'Password123',
        role: 'customer',
        lat: 0,
        lng: 0
      })
    });
    assert(zeroGpsRegRes.status === 400, 'Registration with (0, 0) fallback coordinates rejected with 400');

    // Incompatible vehicle check (mech-7 only supports bike/scooter -> car should fail with 400 VEHICLE_NOT_SUPPORTED)
    const incompatibleMechRes = await fetch(`${baseUrl}/api/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        mechanicId: 'mech-7',
        vehicleId: createdVehicleId,
        serviceType: 'flat_tyre',
        customerLat: 19.1240,
        customerLng: 72.9000,
        customerAddress: 'JVLR, Powai, Mumbai'
      })
    });
    const incompatibleMechData: any = await incompatibleMechRes.json();
    assert(
      incompatibleMechRes.status === 400 && incompatibleMechData.code === 'VEHICLE_NOT_SUPPORTED',
      'Booking a bike-only mechanic (mech-7) for a car is rejected with 400 VEHICLE_NOT_SUPPORTED'
    );

    // Out-of-service-radius check (assignedMechId e.g. mech-3 in Mumbai has 15 km radius; Pune is ~115 km away)
    const outOfRadiusRes = await fetch(`${baseUrl}/api/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        mechanicId: assignedMechId,
        vehicleId: createdVehicleId,
        serviceType: 'flat_tyre',
        customerLat: 18.5204,
        customerLng: 73.8567,
        customerAddress: 'Shivajinagar, Pune'
      })
    });
    const outOfRadiusData: any = await outOfRadiusRes.json();
    assert(
      outOfRadiusRes.status === 400 && outOfRadiusData.code === 'OUTSIDE_SERVICE_RADIUS',
      'Booking mechanic outside serviceRadiusKm is rejected with 400 OUTSIDE_SERVICE_RADIUS'
    );

    // 14. Phase 2: Mechanic Privacy (Public Listing vs Active Booking vs Admin)
    console.log('\n▶ [TEST 14] Testing Mechanic Privacy Controls...');
    const custListMechRes = await fetch(`${baseUrl}/api/mechanics`, {
      headers: { Authorization: `Bearer ${cust2Token}` }
    });
    const custListMechData: any = await custListMechRes.json();
    const publicMechSample = custListMechData.mechanics.find((m: any) => m.id === assignedMechId);
    assert(
      custListMechRes.status === 200 &&
        publicMechSample &&
        publicMechSample.phone === undefined &&
        publicMechSample.email === undefined &&
        publicMechSample.lat === undefined &&
        publicMechSample.lng === undefined &&
        publicMechSample.profile?.currentLat === undefined &&
        publicMechSample.profile?.currentLng === undefined &&
        publicMechSample.profile?.verificationDocs === undefined,
      'GET /api/mechanics hides phone, email, exact GPS coordinates & docs from customer listings'
    );

    const noBookingMechDetailRes = await fetch(`${baseUrl}/api/mechanics/${assignedMechId}`, {
      headers: { Authorization: `Bearer ${cust2Token}` }
    });
    const noBookingMechDetail: any = await noBookingMechDetailRes.json();
    assert(
      noBookingMechDetailRes.status === 200 &&
        noBookingMechDetail.mechanic.phone === undefined &&
        noBookingMechDetail.mechanic.email === undefined &&
        noBookingMechDetail.mechanic.profile?.currentLat === undefined,
      'GET /api/mechanics/:id hides phone, email & exact GPS coordinates without an active booking'
    );

    // Match response must not expose phone
    assert(topMatch.phone === undefined && topMatch.email === undefined, 'POST /api/mechanics/match does not expose phone or email');

    // Create an active booking for cust2 with assignedMechId (near their current coords) and verify active-only disclosure
    const assignedProf = db.getMechanicProfile(assignedMechId)!;
    const activePrivBookingRes = await fetch(`${baseUrl}/api/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cust2Token}` },
      body: JSON.stringify({
        mechanicId: assignedMechId,
        serviceType: 'battery_dead',
        customerLat: assignedProf.currentLat,
        customerLng: assignedProf.currentLng,
        customerAddress: 'Near Workshop, Mumbai'
      })
    });
    const activePrivBookingData: any = await activePrivBookingRes.json();
    const activePrivBookingId = activePrivBookingData.booking?.id;
    assert(activePrivBookingRes.status === 201 && Boolean(activePrivBookingId), 'Active booking created for privacy verification');

    const activeMechDetailRes = await fetch(`${baseUrl}/api/mechanics/${assignedMechId}`, {
      headers: { Authorization: `Bearer ${cust2Token}` }
    });
    const activeMechDetail: any = await activeMechDetailRes.json();
    assert(
      activeMechDetailRes.status === 200 &&
        activeMechDetail.mechanic.hasActiveBooking === true &&
        Boolean(activeMechDetail.mechanic.phone) &&
        Number.isFinite(activeMechDetail.mechanic.profile?.currentLat) &&
        activeMechDetail.mechanic.email === undefined &&
        activeMechDetail.mechanic.profile?.verificationDocs === undefined,
      'GET /api/mechanics/:id reveals phone & tracking coords ONLY to customer with active booking (still hides email & docs)'
    );

    // Admin access to mechanics remains protected & full-featured
    const adminListMechRes = await fetch(`${baseUrl}/api/mechanics`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    const adminListMechData: any = await adminListMechRes.json();
    const adminMechSample = adminListMechData.mechanics.find((m: any) => m.id === 'mech-1');
    assert(
      adminListMechRes.status === 200 &&
        Boolean(adminMechSample?.email) &&
        Boolean(adminMechSample?.phone) &&
        Boolean(adminMechSample?.profile?.verificationDocs),
      'Admin retains protected access to mechanic emails, phones & verification docs'
    );

    // Non-admin still cannot view admin mechanic/complaint lists
    const custAdminComplRes = await fetch(`${baseUrl}/api/admin/complaints`, {
      headers: { Authorization: `Bearer ${cust2Token}` }
    });
    assert(custAdminComplRes.status === 403, 'Non-admin cannot access /api/admin/complaints (403)');

    // 15. Phase 2: Customer Complaints Creation, Ownership & Admin Resolution
    console.log('\n▶ [TEST 15] Testing Customer Complaints Ownership & Admin Resolution...');
    const unauthComplaintRes = await fetch(`${baseUrl}/api/complaints`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bookingId, category: 'overcharging', description: 'Unauthenticated attempt' })
    });
    assert(unauthComplaintRes.status === 401, 'Unauthenticated POST /api/complaints rejected (401)');

    const crossCustComplaintRes = await fetch(`${baseUrl}/api/complaints`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cust2Token}` },
      body: JSON.stringify({ bookingId, category: 'overcharging', description: 'Filing complaint on someone else booking' })
    });
    assert(crossCustComplaintRes.status === 403, 'Customer filing complaint on another customer booking rejected (403)');

    const badCatComplaintRes = await fetch(`${baseUrl}/api/complaints`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ bookingId, category: 'invalid_category', description: 'Bad category test' })
    });
    assert(badCatComplaintRes.status === 400, 'Invalid complaint category rejected (400)');

    const createComplaintRes = await fetch(`${baseUrl}/api/complaints`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        bookingId,
        category: 'delay',
        description: 'Mechanic arrived 25 minutes after original estimate.'
      })
    });
    const createComplaintData: any = await createComplaintRes.json();
    const complaintId = createComplaintData.complaint?.id;
    assert(
      createComplaintRes.status === 201 &&
        Boolean(complaintId) &&
        createComplaintData.complaint.status === 'open' &&
        createComplaintData.complaint.category === 'delay' &&
        Boolean(createComplaintData.complaint.createdAt),
      'Customer complaint created cleanly with category, bookingId, description & submission date'
    );

    const cust1ComplaintsRes = await fetch(`${baseUrl}/api/complaints`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    const cust1ComplaintsData: any = await cust1ComplaintsRes.json();
    assert(
      cust1ComplaintsRes.status === 200 &&
        cust1ComplaintsData.complaints.some((c: any) => c.id === complaintId),
      'Customer GET /api/complaints lists their submitted complaint'
    );

    const cust2ComplaintsRes = await fetch(`${baseUrl}/api/complaints`, {
      headers: { Authorization: `Bearer ${cust2Token}` }
    });
    const cust2ComplaintsData: any = await cust2ComplaintsRes.json();
    assert(
      cust2ComplaintsRes.status === 200 &&
        !cust2ComplaintsData.complaints.some((c: any) => c.id === complaintId),
      'Other customer GET /api/complaints does NOT leak owner complaint'
    );

    const nonAdminResolveRes = await fetch(`${baseUrl}/api/complaints/${complaintId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ status: 'resolved', resolutionNote: 'Self resolve exploit' })
    });
    assert(nonAdminResolveRes.status === 403, 'Non-admin cannot update complaint resolution status (403)');

    const adminResolveRes = await fetch(`${baseUrl}/api/admin/complaints/${complaintId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        status: 'resolved',
        resolutionNote: 'Verified delay due to traffic; issued ₹100 goodwill credit.'
      })
    });
    const adminResolveData: any = await adminResolveRes.json();
    assert(
      adminResolveRes.status === 200 &&
        adminResolveData.complaint.status === 'resolved' &&
        adminResolveData.complaint.resolutionNote.includes('₹100 goodwill credit'),
      'Admin updated complaint status to resolved with resolution note'
    );

    // Test invalid workflow stage skip: requested -> completed directly on activePrivBookingId
    const skipStageRes = await fetch(`${baseUrl}/api/bookings/${activePrivBookingId}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mechToken}` },
      body: JSON.stringify({ status: 'completed' })
    });
    assert(skipStageRes.status === 400, 'Skipping workflow stages (requested -> completed) rejected with 400');

    // Simulate full server restart by clearing memory & reloading from disk
    db.reloadFromDisk();
    const persistedBooking = db.getBooking(bookingId);
    const persistedComplaint = db.getComplaintById(complaintId);
    assert(Boolean(persistedBooking) && persistedBooking?.status === 'payment_completed' && persistedBooking?.timeline.length >= 6, 'Booking & full timeline survive simulated server restart');
    assert(Boolean(persistedComplaint) && persistedComplaint?.status === 'resolved', 'Complaint & admin resolution survive simulated server restart');

    // 16. Production Audit: Mechanic Registration, Verification, Online/Offline Persistence & Full Matching Matrix (Nashik zone)
    console.log('\n▶ [TEST 16] Auditing Mechanic Availability, Verification, Radius, Equipment, Busy & Closest Ranking...');
    const zoneCustLat = 19.9975;
    const zoneCustLng = 73.7898; // Nashik (~135 km from Mumbai demo mechanics)

    const registerAuditMechanic = async (suffix: string, opts: {
      lat?: number;
      lng?: number;
      verify?: boolean;
      online?: boolean;
      equipment?: string[];
      skills?: string[];
      serviceRadiusKm?: number;
      supportedVehicleTypes?: string[];
    }) => {
      const mRes = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: `Audit Mech ${suffix}`,
          email: `audit_${suffix}_${ts}@example.com`,
          phone: `+91 98000 ${String(Math.floor(10000 + Math.random() * 89999))}`,
          password: 'MechPassword@123',
          role: 'mechanic',
          workshopName: `Audit Garage ${suffix}`,
          ...(opts.lat !== undefined && opts.lng !== undefined ? { lat: opts.lat, lng: opts.lng, address: 'Nashik, Maharashtra' } : {}),
          ...(opts.skills ? { skills: opts.skills } : {}),
          ...(opts.equipment ? { equipment: opts.equipment } : {}),
          ...(opts.supportedVehicleTypes ? { supportedVehicleTypes: opts.supportedVehicleTypes } : {}),
          ...(opts.serviceRadiusKm ? { serviceRadiusKm: opts.serviceRadiusKm } : {})
        })
      });
      const mData: any = await mRes.json();
      const mId = mData.user?.id as string;
      const mTok = mData.token as string;
      if (opts.verify) {
        await fetch(`${baseUrl}/api/admin/mechanics/${mId}/verify`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
          body: JSON.stringify({ isVerified: true })
        });
      }
      if (opts.online === false) {
        await fetch(`${baseUrl}/api/mechanics/${mId}/status`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mTok}` },
          body: JSON.stringify({ isOnline: false })
        });
      }
      return { id: mId, token: mTok, regData: mData };
    };

    // Unverified online mechanic nearby (0.1 km away) -> must be excluded until verified
    const unverifiedMech = await registerAuditMechanic('unverified', {
      lat: 19.9980,
      lng: 73.7900,
      verify: false
    });
    assert(
      unverifiedMech.regData.user.profile?.currentLat === 19.9980 &&
        unverifiedMech.regData.user.profile?.currentLng === 73.7900 &&
        unverifiedMech.regData.user.profile?.isVerified === false,
      'Mechanic registration saves exact GPS coordinates and starts unverified'
    );

    // Offline verified mechanic nearby (0.2 km away) -> excluded & persists offline across GPS ping
    const offlineMech = await registerAuditMechanic('offline', {
      lat: 19.9990,
      lng: 73.7905,
      verify: true,
      online: false
    });
    // Background GPS ping WITHOUT isOnline must NOT flip offline mechanic back online
    await fetch(`${baseUrl}/api/mechanics/${offlineMech.id}/status`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${offlineMech.token}` },
      body: JSON.stringify({ lat: 19.9991, lng: 73.7906, accuracy: 15 })
    });
    assert(db.getMechanicProfile(offlineMech.id)?.isOnline === false, 'Background GPS sync preserves offline status');

    // Online verified mechanic outside service radius (25 km away, 10 km radius)
    const outsideRadiusMech = await registerAuditMechanic('far', {
      lat: 20.2200,
      lng: 73.7900,
      verify: true,
      serviceRadiusKm: 10
    });

    // Verified mechanic without GPS coordinates
    const noGpsMech = await registerAuditMechanic('nogps', { verify: true });
    assert(db.getMechanicProfile(noGpsMech.id)?.isOnline === false, 'Mechanic without GPS coordinates stays offline');
    // Force online without GPS coordinates to test matcher guard
    await fetch(`${baseUrl}/api/mechanics/${noGpsMech.id}/status`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${noGpsMech.token}` },
      body: JSON.stringify({ isOnline: true })
    });

    // Verified online mechanic nearby (0.3 km away) with incompatible equipment & skills for battery_dead
    const incompEquipMech = await registerAuditMechanic('incomp', {
      lat: 19.9995,
      lng: 73.7910,
      verify: true,
      skills: ['Dent Repair', 'Windshield Wiper'],
      equipment: ['Dent Puller', 'Paint Touchup Pen']
    });

    // Verified online mechanic nearby (0.4 km away) who will become BUSY
    const busyMech = await registerAuditMechanic('busy', {
      lat: 20.0005,
      lng: 73.7910,
      verify: true
    });
    const busyZoneCustRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Nashik Zone Customer',
        email: `nashik_cust_${ts}@example.com`,
        phone: uniqPhone('95'),
        password: 'Password@123',
        role: 'customer',
        lat: zoneCustLat,
        lng: zoneCustLng
      })
    });
    const busyZoneCustData: any = await busyZoneCustRes.json();
    const zoneCustToken = busyZoneCustData.token as string;
    const busyOrderRes = await fetch(`${baseUrl}/api/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${zoneCustToken}` },
      body: JSON.stringify({
        mechanicId: busyMech.id,
        serviceType: 'battery_dead',
        customerLat: zoneCustLat,
        customerLng: zoneCustLng,
        customerAddress: 'CBS Circle, Nashik'
      })
    });
    const busyOrderData: any = await busyOrderRes.json();
    assert(busyOrderRes.status === 201, 'Seed active booking on busy test mechanic succeeded');
    await fetch(`${baseUrl}/api/bookings/${busyOrderData.booking.id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${busyMech.token}` },
      body: JSON.stringify({ status: 'accepted' })
    });

    // Match before ANY eligible nearby mechanic exists -> must return 0 matches + clear diagnostics (not busy/offline/unverified/far/incomp/noGps)
    const zeroEligRes = await fetch(`${baseUrl}/api/mechanics/match`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cust2Token}` },
      body: JSON.stringify({
        customerLat: zoneCustLat,
        customerLng: zoneCustLng,
        vehicleType: 'car',
        problemType: 'battery_dead',
        requiredEquipment: ['Heavy Duty Jumper Cables', 'Portable Jump Starter Pack']
      })
    });
    const zeroEligData: any = await zeroEligRes.json();
    assert(
      zeroEligRes.status === 200 &&
        zeroEligData.matches.length === 0 &&
        zeroEligData.counts.unverifiedMechanics >= 1 &&
        zeroEligData.counts.offlineMechanics >= 1 &&
        zeroEligData.counts.busyMechanics >= 1 &&
        zeroEligData.counts.missingGpsMechanics >= 1 &&
        zeroEligData.counts.incompatibleMechanics >= 1 &&
        zeroEligData.counts.outsideRadiusMechanics >= 1,
      'Matcher excludes unverified, offline, busy, no-GPS, incompatible & out-of-radius mechanics with accurate counts'
    );

    // Cancel Test 14's activePrivBookingId so cust2Token has no duplicate active booking
    await fetch(`${baseUrl}/api/bookings/${activePrivBookingId}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cust2Token}` },
      body: JSON.stringify({ status: 'cancelled' })
    });

    // Booking confirmation when no eligible mechanic exists (explicit unverified/offline/busy/incomp/no-GPS/far) must fail with exact error codes
    const unverifiedBookRes = await fetch(`${baseUrl}/api/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cust2Token}` },
      body: JSON.stringify({
        mechanicId: unverifiedMech.id,
        serviceType: 'battery_dead',
        customerLat: zoneCustLat,
        customerLng: zoneCustLng,
        customerAddress: 'CBS Circle, Nashik'
      })
    });
    const unverifiedBookData: any = await unverifiedBookRes.json();
    assert(
      unverifiedBookRes.status === 403 && unverifiedBookData.code === 'MECHANIC_NOT_VERIFIED',
      'Booking an unverified mechanic rejected with 403 MECHANIC_NOT_VERIFIED'
    );

    const offlineBookRes = await fetch(`${baseUrl}/api/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cust2Token}` },
      body: JSON.stringify({
        mechanicId: offlineMech.id,
        serviceType: 'battery_dead',
        customerLat: zoneCustLat,
        customerLng: zoneCustLng,
        customerAddress: 'CBS Circle, Nashik'
      })
    });
    const offlineBookData: any = await offlineBookRes.json();
    assert(
      offlineBookRes.status === 409 && offlineBookData.code === 'MECHANIC_OFFLINE',
      'Booking an offline mechanic rejected with 409 MECHANIC_OFFLINE'
    );

    const busyBookZoneRes = await fetch(`${baseUrl}/api/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cust2Token}` },
      body: JSON.stringify({
        mechanicId: busyMech.id,
        serviceType: 'battery_dead',
        customerLat: zoneCustLat,
        customerLng: zoneCustLng,
        customerAddress: 'CBS Circle, Nashik'
      })
    });
    const busyBookZoneData: any = await busyBookZoneRes.json();
    assert(
      busyBookZoneRes.status === 409 && busyBookZoneData.code === 'MECHANIC_BUSY',
      'Booking a busy mechanic rejected with 409 MECHANIC_BUSY'
    );

    const incompBookRes = await fetch(`${baseUrl}/api/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cust2Token}` },
      body: JSON.stringify({
        mechanicId: incompEquipMech.id,
        serviceType: 'battery_dead',
        customerLat: zoneCustLat,
        customerLng: zoneCustLng,
        customerAddress: 'CBS Circle, Nashik'
      })
    });
    const incompBookData: any = await incompBookRes.json();
    assert(
      incompBookRes.status === 400 && incompBookData.code === 'INCOMPATIBLE_MECHANIC',
      'Booking mechanic with incompatible equipment/skills rejected with 400 INCOMPATIBLE_MECHANIC'
    );

    // Add TWO verified online eligible mechanics (one ~3.0 km away with huge radius 50km, one ~0.6 km away with 15km radius)
    const fartherEligibleMech = await registerAuditMechanic('elig_farther', {
      lat: 20.0240,
      lng: 73.7900,
      verify: true,
      serviceRadiusKm: 50
    });
    const closestEligibleMech = await registerAuditMechanic('elig_closest', {
      lat: 20.0020,
      lng: 73.7910,
      verify: true,
      serviceRadiusKm: 15
    });

    const multiMatchRes = await fetch(`${baseUrl}/api/mechanics/match`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cust2Token}` },
      body: JSON.stringify({
        customerLat: zoneCustLat,
        customerLng: zoneCustLng,
        vehicleType: 'car',
        problemType: 'battery_dead',
        requiredEquipment: ['Heavy Duty Jumper Cables', 'Portable Jump Starter Pack']
      })
    });
    const multiMatchData: any = await multiMatchRes.json();
    assert(
      multiMatchRes.status === 200 &&
        multiMatchData.matches.length === 2 &&
        multiMatchData.matches[0].mechanicId === closestEligibleMech.id &&
        multiMatchData.matches[1].mechanicId === fartherEligibleMech.id,
      'Multiple eligible mechanics ranked properly with closest eligible mechanic selected #1'
    );

    // Clean up temporary audit bookings & online statuses so dev DB stays tidy
    await fetch(`${baseUrl}/api/bookings/${busyOrderData.booking.id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${busyMech.token}` },
      body: JSON.stringify({ status: 'cancelled' })
    });
    for (const m of [unverifiedMech, offlineMech, outsideRadiusMech, noGpsMech, incompEquipMech, busyMech, fartherEligibleMech, closestEligibleMech]) {
      await db.updateMechanicProfile(m.id, { isOnline: false });
    }

    console.log('\n====================================================');
    console.log(`📊 TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
    console.log('====================================================');
  } catch (err) {
    console.error('💥 Test execution threw an unexpected error:', err);
    failed++;
  } finally {
    // Restore mechanic online statuses
    for (const [mId, wasOnline] of originalOnlineMap.entries()) {
      await db.updateMechanicProfile(mId, { isOnline: wasOnline });
    }
    server.close();
    mockOsrmServer.close();
  }

  process.exit(failed > 0 ? 1 : 0);
}

runTests();
