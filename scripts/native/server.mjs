#!/usr/bin/env node
// Everything the app talks to in the native test (.github/workflows/native.yml), on one address:
// a stand-in for Clerk, the local backend of pryv-tee, and a place for the self-test's results.
// It offers one key exchange group and records from the wire what each client offers and gets.
// usage: node server.mjs <folder of keys.sh> <X25519MLKEM768 | X25519> [port]
import { sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { request } from 'node:http';
import { createServer as createHttps } from 'node:https';
import { connect, createServer as createTcp } from 'node:net';
import path from 'node:path';

const [folder, group, port = '443'] = process.argv.slice(2);
const log = (line) => console.log(line);

const GROUPS = { 0x11ec: 'X25519MLKEM768', 0x1d: 'X25519', 0x17: 'P-256', 0x18: 'P-384', 0x19: 'P-521' };
const nameOf = (id) => GROUPS[id] ?? `0x${id.toString(16)}`;

// The extensions of the ClientHello or ServerHello that starts a stream (RFC 8446, section 4.1).
function helloExtensions(bytes, isClient) {
  let at = 44 + bytes[43]; // after the record and message headers, version, random and session id
  if (isClient) at += 2 + bytes.readUInt16BE(at); // cipher suites
  at += isClient ? 1 + bytes[at] : 3; // compression methods, or the chosen suite and method
  const end = at + 2 + bytes.readUInt16BE(at);
  const extensions = new Map();
  for (at += 2; at < end; at += 4 + bytes.readUInt16BE(at + 2)) {
    extensions.set(bytes.readUInt16BE(at), bytes.subarray(at + 4, at + 4 + bytes.readUInt16BE(at + 2)));
  }
  return extensions;
}

function offeredGroups(hello) {
  const list = helloExtensions(hello, true).get(10)?.subarray(2) ?? Buffer.alloc(0);
  const ids = Array.from({ length: list.length / 2 }, (_, index) => list.readUInt16BE(index * 2));
  return ids.filter((id) => (id & 0x0f0f) !== 0x0a0a).map(nameOf); // without GREASE (RFC 8701)
}

// The first TLS record of a stream, once all of it has arrived.
function firstRecord(stream, done) {
  let bytes = Buffer.alloc(0);
  const read = (chunk) => {
    bytes = Buffer.concat([bytes, chunk]);
    if (bytes.length < 5 || bytes.length < 5 + bytes.readUInt16BE(3)) return;
    stream.off('data', read);
    done(bytes);
  };
  stream.on('data', read);
}

// Clerk, as far as the app needs it. A phone without a client token is signed out. A phone that sends
// the token of an earlier answer had it in its secure store, and counts as signed in.
const CLIENT_TOKEN = 'made-up-client-token';
const times = { created_at: 0, updated_at: 0, last_active_at: 0, expire_at: 4e12, abandon_at: 4e12 };
const user = { object: 'user', id: process.env.CLERK_USER ?? 'user_test', unsafe_metadata: {}, ...times };
const clientOf = (sessions) => ({ object: 'client', id: 'client_test', sessions, last_active_session_id: sessions[0]?.id ?? null, sign_in: null, sign_up: null, ...times });
const encode = (value) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');
function sessionToken() {
  const now = Math.floor(Date.now() / 1000);
  const claims = { iss: 'https://clerk.pryv.test', sub: user.id, sid: 'sess_test', iat: now, nbf: now - 5, exp: now + 60, pryv_dk: user.unsafe_metadata.pryv_devices ?? [] };
  const text = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode(claims)}`;
  return `${text}.${sign('sha256', Buffer.from(text), readFileSync(path.join(folder, 'clerk.key'))).toString('base64url')}`;
}
function clerk(pathname, signedIn, form) {
  if (pathname === '/v1/environment') return { id: 'cacheable-answer' };
  if (pathname === '/v1/client') return { response: clientOf(signedIn ? [{ object: 'session', id: 'sess_test', status: 'active', user, ...times }] : []) };
  if (pathname === '/v1/me') {
    if (form.has('unsafe_metadata')) user.unsafe_metadata = JSON.parse(form.get('unsafe_metadata'));
    return { response: user };
  }
  return pathname === '/v1/client/sessions/sess_test/tokens' ? { object: 'token', jwt: sessionToken() } : null;
}

const bodyOf = async (req) => {
  let body = '';
  for await (const chunk of req.setEncoding('utf8')) body += chunk;
  return body;
};

const server = createHttps({
  cert: readFileSync(path.join(folder, 'cert.pem')),
  key: readFileSync(path.join(folder, 'key.pem')),
  minVersion: 'TLSv1.3',
  ecdhCurve: group,
}, async (req, res) => {
  const { pathname } = new URL(req.url, 'https://localhost');
  const json = (status, body, headers = {}) => res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body));
  if (req.headers.host.startsWith('clerk.')) {
    const signedIn = req.headers.authorization === CLIENT_TOKEN;
    log(`http ${req.method} ${req.headers.host}${pathname} token from the phone: ${signedIn ? 'yes' : 'no'}`);
    const answer = clerk(pathname, signedIn, new URLSearchParams(await bodyOf(req)));
    // One answer may be cached, so that a cache on the phone's disk would show.
    const cache = pathname === '/v1/environment' ? { 'cache-control': 'max-age=3600' } : {};
    return answer ? json(200, answer, { authorization: CLIENT_TOKEN, ...cache }) : json(404, { errors: [] });
  }
  if (pathname === '/results') {
    const { platform, osVersion, passed, failed, skipped, results } = JSON.parse(await bodyOf(req));
    for (const { name, ok, skipped: skip, ms, detail = '' } of results) log(`self-test ${skip ? 'SKIP' : ok ? 'PASS' : 'FAIL'} ${name} (${ms} ms) ${detail}`);
    log(`self-test on ${platform} ${osVersion}: ${passed} passed, ${failed} failed, ${skipped} skipped`);
    return json(200, {});
  }
  const backend = request({ host: '127.0.0.1', port: 8787, method: req.method, path: req.url, headers: req.headers }, (answer) => {
    log(`http ${req.method} ${req.headers.host}${pathname} ${answer.statusCode}`);
    res.writeHead(answer.statusCode, answer.headers);
    answer.pipe(res);
  });
  backend.on('error', () => json(502, { error: 'The local backend does not run.' }));
  return req.pipe(backend);
});

server.listen(0, '127.0.0.1', () => {
  createTcp((client) => {
    const inner = connect(server.address().port, '127.0.0.1');
    let offered = [];
    firstRecord(client, (hello) => { offered = offeredGroups(hello); });
    firstRecord(inner, (record) => {
      const result = record[0] === 21 ? `refused (alert ${record[6]})` : nameOf(helloExtensions(record, false).get(51).readUInt16BE(0));
      log(`tls offered: ${offered.join(' ')} | used: ${result}`);
    });
    for (const socket of [client, inner]) socket.on('error', () => { client.destroy(); inner.destroy(); });
    client.pipe(inner).pipe(client);
  }).listen(Number(port), '0.0.0.0', () => log(`server offers only ${group}`));
});
