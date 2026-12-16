import { createServer } from 'node:https';
import { referenceTlsOptions } from './transport.js';
import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import { buildRouter } from './routes.js';

const app = express();
app.disable('x-powered-by');
app.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  next();
});

const defaultAllowedOrigins = [
  'http://localhost:19006',
  'http://localhost:8081',
  'http://127.0.0.1:19006',
  'http://127.0.0.1:8081',
];

const configuredOrigins = String(process.env.CORS_ORIGINS || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

const allowedOrigins = new Set([...defaultAllowedOrigins, ...configuredOrigins]);

const corsOptions = {
  origin: (
    origin: string | undefined,
    callback: (err: Error | null, allow?: boolean) => void
  ) => {
      // Allow non-browser/native clients that do not send Origin.
      if (!origin) {
        callback(null, true);
        return;
      }
      if (allowedOrigins.has(origin)) {
        callback(null, true);
        return;
      }
      callback(new Error('Not allowed by CORS'));
    },
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: [
    'Content-Type',
    'Accept',
    'Prefer',
    'X-Request-Id',
    'X-Wallet-Address',
    'X-Auth-Message',
    'X-Auth-Sig',
    'X-Auth-Ts',
  ],
};

app.use(cors(corsOptions));
app.use(express.json({ limit: '10mb' }));

app.use(buildRouter());

const port = Number(process.env.PORT || 8787);
const host = String(process.env.HOST || '127.0.0.1');
const tlsOptions = referenceTlsOptions(process.env);
if (tlsOptions) {
  createServer(tlsOptions, app).listen(port, host);
} else {
  app.listen(port, host);
}
