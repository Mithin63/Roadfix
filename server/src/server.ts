import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { connectMongoDB, getDatabaseStatus } from './config/database';
import { assertJwtSecretConfigured } from './middleware/auth';

import authRoutes from './routes/auth';
import vehicleRoutes from './routes/vehicles';
import mechanicRoutes from './routes/mechanics';
import bookingRoutes from './routes/bookings';
import aiRoutes from './routes/ai';
import paymentRoutes from './routes/payments';
import reviewRoutes from './routes/reviews';
import chatRoutes from './routes/chat';
import maintenanceRoutes from './routes/maintenance';
import sosRoutes from './routes/sos';
import adminRoutes from './routes/admin';
import notificationRoutes from './routes/notifications';
import complaintRoutes from './routes/complaints';

dotenv.config();
if (fs.existsSync('/etc/secrets/.env')) {
  dotenv.config({ path: '/etc/secrets/.env' });
}

// Fail fast in production if JWT_SECRET is missing or weak
try {
  assertJwtSecretConfigured();
} catch (err: any) {
  console.error(err.message);
  process.exit(1);
}

const app = express();
const PORT = process.env.PORT || 5000;

app.set('trust proxy', 1);

// Security headers
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// Middleware
app.use(cors({
  origin: true,
  credentials: true
}));
app.use(express.json({ limit: '20mb' }));
app.use(express.urlencoded({ extended: true, limit: '20mb' }));

// Request logger
app.use((req, _res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.url}`);
  next();
});

// Mount API routes
app.use('/api/auth', authRoutes);
app.use('/api/vehicles', vehicleRoutes);
app.use('/api/mechanics', mechanicRoutes);
app.use('/api/bookings', bookingRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/payments', paymentRoutes);
app.use('/api/reviews', reviewRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/maintenance', maintenanceRoutes);
app.use('/api/sos', sosRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/complaints', complaintRoutes);

// Health check & database connection status (truthful persistence reporting)
app.get('/api/health', (_req, res) => {
  const dbStatus = getDatabaseStatus();
  res.json({
    status: 'ok',
    service: 'Roadfix API',
    version: '1.0.0',
    database: dbStatus.mongoConnected
      ? 'MongoDB Connected & Persistent'
      : dbStatus.strictMode
      ? 'MongoDB Disconnected (Strict Persistence Mode)'
      : 'Development Local JSON Fallback (MongoDB Disconnected)',
    mongoConnected: dbStatus.mongoConnected,
    persistenceMode: dbStatus.persistenceMode,
    isPermanent: dbStatus.isPermanent,
    strictMode: dbStatus.strictMode,
    uriConfigured: dbStatus.uriConfigured,
    uriSource: dbStatus.uriSource,
    warning: dbStatus.warning,
    lastDbError: dbStatus.lastError || dbStatus.lastWriteError || null,
    timestamp: new Date().toISOString()
  });
});

// Serve frontend static build in production
const candidatePaths = [
  path.resolve(__dirname, '../../client/dist'),
  path.resolve(__dirname, '../client/dist'),
  path.resolve(process.cwd(), 'client/dist'),
  path.resolve(process.cwd(), '../client/dist')
];
const clientDistPath = candidatePaths.find(p => fs.existsSync(p));
console.log(`[Static Files] Candidate paths tested: ${candidatePaths.join(', ')}`);
console.log(`[Static Files] Client path resolved: ${clientDistPath || 'NONE FOUND'}`);

if (clientDistPath) {
  console.log(`📦 Serving frontend build from: ${clientDistPath}`);
  app.use(express.static(clientDistPath));
  app.get('*', (req, res, next) => {
    if (req.url.startsWith('/api')) {
      return next();
    }
    res.sendFile(path.join(clientDistPath, 'index.html'));
  });
} else {
  app.get('/', (_req, res) => {
    res.send(`
      <!DOCTYPE html>
      <html>
        <head><title>Roadfix Backend API</title></head>
        <body style="font-family: sans-serif; background: #0f172a; color: #f8fafc; padding: 40px; text-align: center;">
          <h1>🚗 Roadfix API Server is Running</h1>
          <p>Health Check: <a style="color: #38bdf8;" href="/api/health">/api/health</a></p>
          <p>If you're hosting the frontend separately, connect it using this URL.</p>
        </body>
      </html>
    `);
  });
}

// Connect to MongoDB and start listening (fail fast in production if MongoDB cannot connect)
connectMongoDB()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`🚀 Roadfix Server running on port ${PORT}`);
      console.log(`📍 API base: http://localhost:${PORT}/api`);
    });
  })
  .catch((err: any) => {
    console.error('❌ Server startup aborted due to database requirement:', err?.message || err);
    process.exit(1);
  });

export default app;
