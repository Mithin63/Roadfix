import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { db } from '../services/db';

export const JWT_SECRET = process.env.JWT_SECRET || 'roadfix-super-secret-jwt-key-2026';

export interface AuthenticatedUser {
  id: string;
  email: string;
  role: 'customer' | 'mechanic' | 'admin';
}

export interface AuthenticatedRequest extends Request {
  user?: AuthenticatedUser;
}

export const generateToken = (user: { id: string; email: string; role: string }): string => {
  return jwt.sign(
    {
      id: user.id,
      email: user.email.toLowerCase(),
      role: user.role
    },
    JWT_SECRET,
    { expiresIn: '30d' }
  );
};

export const authenticateToken = (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  const headerUserId = req.headers['x-user-id'] as string;

  if (token) {
    try {
      const decoded = jwt.verify(token, JWT_SECRET) as AuthenticatedUser;
      req.user = decoded;
      return next();
    } catch (err: any) {
      // If token expired or invalid, check if x-user-id matches a registered user in db
      if (headerUserId) {
        const fallbackUser = db.getUser(headerUserId);
        if (fallbackUser && !fallbackUser.isBlocked) {
          req.user = {
            id: fallbackUser.id,
            email: fallbackUser.email,
            role: fallbackUser.role
          };
          return next();
        }
      }
      return res.status(401).json({
        success: false,
        message: 'Invalid or expired authentication session. Please sign in again.'
      });
    }
  }

  // Fallback to x-user-id for backward compatibility
  if (headerUserId) {
    const user = db.getUser(headerUserId);
    if (user && !user.isBlocked) {
      req.user = {
        id: user.id,
        email: user.email,
        role: user.role
      };
      return next();
    }
  }

  return res.status(401).json({
    success: false,
    message: 'Authentication required. Please sign in to access this resource.'
  });
};

export const optionalAuth = (
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction
) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  const headerUserId = req.headers['x-user-id'] as string;

  if (token) {
    try {
      const decoded = jwt.verify(token, JWT_SECRET) as AuthenticatedUser;
      req.user = decoded;
    } catch {
      // Ignore token decode error for optional auth
    }
  } else if (headerUserId) {
    const user = db.getUser(headerUserId);
    if (user) {
      req.user = {
        id: user.id,
        email: user.email,
        role: user.role
      };
    }
  }
  next();
};

export const requireRole = (allowedRoles: Array<'customer' | 'mechanic' | 'admin'>) => {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required.'
      });
    }

    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: `Forbidden: This resource requires one of [${allowedRoles.join(', ')}] permissions.`
      });
    }

    next();
  };
};
