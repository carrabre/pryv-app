import express from 'express';
import cors from 'cors';
import { buildRouter } from './routes.js';
import { log } from './log.js';

const app = express();

app.use(cors());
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
app.listen(port, () => {
  log('info', 'server.started', { extra: { port } });
});


