import express from 'express';
import cors from 'cors';
import { buildRouter } from './routes.js';
import { log } from './log.js';

const app = express();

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

app.use((req: any, _res: any, next: any) => {
  const start = Date.now();
  req.on('close', () => {
    log('info', 'http.closed', {
      requestId: String(req.headers['x-request-id'] || ''),
      route: req.path,
      extra: { method: req.method, ms: Date.now() - start },
    });
  });
  next();
});

app.use(buildRouter());

const port = Number(process.env.PORT || 8787);
const host = String(process.env.HOST || '127.0.0.1');
app.listen(port, host, () => {
  log('info', 'server.started', { extra: { host, port } });
});
