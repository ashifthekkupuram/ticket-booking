import 'dotenv/config';
import type { Request, Response, NextFunction } from 'express';
import { createProxyMiddleware } from 'http-proxy-middleware';
import { randomUUID } from 'node:crypto';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const url = (portVar: string, fallback: number) =>
  `http://localhost:${process.env[portVar] ?? fallback}`;

const IDENTITY = url('IDENTITY_PORT', 3001);
const EVENT = url('EVENT_PORT', 3002);
const RESERVATION = url('RESERVATION_PORT', 3003);
const TICKET = url('TICKET_PORT', 3005);

const proxyTo = (target: string) =>
  createProxyMiddleware({ target, changeOrigin: false, xfwd: true });

interface Route {
  prefix: string;
  isPublic: (req: Request) => boolean;
  proxy: ReturnType<typeof createProxyMiddleware>;
}

const isGet = (req: Request) => req.method === 'GET';

const routes: Route[] = [
  { prefix: '/api/auth', isPublic: () => true, proxy: proxyTo(IDENTITY) },
  { prefix: '/events', isPublic: isGet, proxy: proxyTo(EVENT) },
  {
    prefix: '/reservations',
    isPublic: () => false,
    proxy: proxyTo(RESERVATION),
  },
  { prefix: '/tickets', isPublic: () => false, proxy: proxyTo(TICKET) },
];

interface SessionUser {
  id: string;
  role: string;
}

async function getSessionUser(
  cookie: string | undefined,
): Promise<SessionUser | null> {
  if (!cookie) return null;

  const response = await fetch(`${IDENTITY}/api/auth/get-session`, {
    headers: { cookie },
  });
  if (!response.ok) throw new Error(`Identity returned ${response.status}`);

  const body = (await response.json()) as {
    user?: { id: string; role?: string | null };
  } | null;
  if (!body?.user) return null;

  return { id: body.user.id, role: body.user.role ?? 'user' };
}

export async function gatewayMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  delete req.headers['x-user-id'];
  delete req.headers['x-user-role'];

  const incoming = req.headers['x-correlation-id'];
  const correlationId =
    typeof incoming === 'string' && UUID_RE.test(incoming)
      ? incoming
      : randomUUID();
  req.headers['x-correlation-id'] = correlationId;
  res.setHeader('x-correlation-id', correlationId);

  const route = routes.find(
    (r) => req.path === r.prefix || req.path.startsWith(`${r.prefix}/`),
  );
  if (!route) {
    next();
    return;
  }

  if (!route.isPublic(req)) {
    let user: SessionUser | null;
    try {
      user = await getSessionUser(req.headers.cookie);
    } catch {
      res
        .status(502)
        .json({ statusCode: 502, message: 'Auth service unavailable' });
      return;
    }
    if (!user) {
      res.status(401).json({ statusCode: 401, message: 'Unauthorized' });
      return;
    }
    req.headers['x-user-id'] = user.id;
    req.headers['x-user-role'] = user.role;
  }

  route.proxy(req, res, next);
}
