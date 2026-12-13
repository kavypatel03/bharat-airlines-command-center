import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import type { UserRole } from '../models/User.js';

export interface AuthPayload {
  userId: string;
  email: string;
  fullName: string;
  role: UserRole;
  corporateAccountId?: string;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthPayload;
    }
  }
}

export function signAuthToken(payload: AuthPayload): string {
  return jwt.sign(payload, env.jwtSecret, { expiresIn: '7d' });
}

export function optionalAuth(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) {
    const token = header.slice(7);
    try {
      req.auth = jwt.verify(token, env.jwtSecret) as AuthPayload;
    } catch {
      // Ignore expired/invalid optional tokens
    }
  }
  next();
}

export function requireAuth(allowedRoles?: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication token required' });
      return;
    }
    try {
      const payload = jwt.verify(header.slice(7), env.jwtSecret) as AuthPayload;
      if (allowedRoles && !allowedRoles.includes(payload.role)) {
        res.status(403).json({ error: `Requires role: ${allowedRoles.join(' or ')}` });
        return;
      }
      req.auth = payload;
      next();
    } catch {
      res.status(401).json({ error: 'Invalid or expired authentication token' });
    }
  };
}
