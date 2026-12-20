import http from 'node:http';
import { randomUUID } from 'node:crypto';

const PORT = Number(process.env.PORT || 3456);
const HOST = process.env.HOST || '127.0.0.1';

const contacts = [
  {
    id: 'cnt-1001',
    name: 'Alice Nguyen',
    email: 'alice@acme.io',
    company: 'Acme Corp',
    stage: 'qualified',
    createdAt: '2026-01-10T09:00:00.000Z',
    updatedAt: '2026-01-10T09:00:00.000Z',
  },
  {
    id: 'cnt-1002',
    name: 'Marcus Chen',
    email: 'marcus@globex.dev',
    company: 'Globex Labs',
    stage: 'lead',
    createdAt: '2026-01-12T14:30:00.000Z',
    updatedAt: '2026-01-12T14:30:00.000Z',
  },
  {
    id: 'cnt-1003',
    name: 'Sofia Patel',
    email: 'sofia@northstar.co',
    company: 'Northstar Systems',
    stage: 'customer',
    createdAt: '2026-01-15T11:15:00.000Z',
    updatedAt: '2026-01-15T11:15:00.000Z',
  },
];

const deals = [
  {
    id: 'dl-2001',
    title: 'Acme Annual Enterprise License',
    value: 48000,
    stage: 'proposal',
    contactId: 'cnt-1001',
    createdAt: '2026-01-11T10:00:00.000Z',
    updatedAt: '2026-01-11T10:00:00.000Z',
  },
  {
    id: 'dl-2002',
    title: 'Globex Team Onboarding',
    value: 12500,
    stage: 'discovery',
    contactId: 'cnt-1002',
    createdAt: '2026-01-13T16:00:00.000Z',
    updatedAt: '2026-01-13T16:00:00.000Z',
  },
  {
    id: 'dl-2003',
    title: 'Northstar Renewal + Add-on Seats',
    value: 72000,
    stage: 'closed-won',
    contactId: 'cnt-1003',
    createdAt: '2026-01-16T08:45:00.000Z',
    updatedAt: '2026-01-16T08:45:00.000Z',
  },
];

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
}

function sendJson(res, statusCode, payload) {
  setCorsHeaders(res);
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload, null, 2));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1_000_000) {
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      if (!raw.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  setCorsHeaders(res);

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = new URL(req.url || '/', `http://${req.headers.host || `${HOST}:${PORT}`}`);
  const pathname = url.pathname.replace(/\/+$/, '') || '/';
  const method = req.method || 'GET';

  try {
    // GET /api/health
    if (method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, {
        ok: true,
        service: 'crm-crud-api',
        contactsCount: contacts.length,
        dealsCount: deals.length,
      });
    }

    // GET /api/contacts (?q=)
    if (method === 'GET' && pathname === '/api/contacts') {
      const q = (url.searchParams.get('q') || '').trim().toLowerCase();
      const filtered = q
        ? contacts.filter((c) =>
            [c.name, c.email, c.company, c.stage].some((field) =>
              String(field || '').toLowerCase().includes(q)
            )
          )
        : contacts;
      return sendJson(res, 200, { data: filtered, count: filtered.length });
    }

    // POST /api/contacts
    if (method === 'POST' && pathname === '/api/contacts') {
      const body = await readJsonBody(req);
      if (!body.name || !body.email) {
        return sendJson(res, 400, { error: 'Fields "name" and "email" are required' });
      }
      const now = new Date().toISOString();
      const contact = {
        id: `cnt-${randomUUID().slice(0, 8)}`,
        name: String(body.name),
        email: String(body.email),
        company: body.company ? String(body.company) : '',
        stage: body.stage ? String(body.stage) : 'lead',
        createdAt: now,
        updatedAt: now,
      };
      contacts.push(contact);
      return sendJson(res, 201, contact);
    }

    // /api/contacts/:id
    const contactMatch = pathname.match(/^\/api\/contacts\/([^/]+)$/);
    if (contactMatch) {
      const id = decodeURIComponent(contactMatch[1]);
      const index = contacts.findIndex((c) => c.id === id);

      if (index === -1) {
        return sendJson(res, 404, { error: 'Contact not found', id });
      }

      if (method === 'GET') {
        return sendJson(res, 200, contacts[index]);
      }

      if (method === 'PATCH') {
        const body = await readJsonBody(req);
        const current = contacts[index];
        const updated = {
          ...current,
          ...(body.name !== undefined ? { name: String(body.name) } : {}),
          ...(body.email !== undefined ? { email: String(body.email) } : {}),
          ...(body.company !== undefined ? { company: String(body.company) } : {}),
          ...(body.stage !== undefined ? { stage: String(body.stage) } : {}),
          updatedAt: new Date().toISOString(),
        };
        contacts[index] = updated;
        return sendJson(res, 200, updated);
      }

      if (method === 'DELETE') {
        contacts.splice(index, 1);
        return sendJson(res, 200, { deleted: true, id });
      }
    }

    // GET /api/deals
    if (method === 'GET' && pathname === '/api/deals') {
      const stage = (url.searchParams.get('stage') || '').trim().toLowerCase();
      const contactId = (url.searchParams.get('contactId') || '').trim();
      let filtered = deals;
      if (stage) {
        filtered = filtered.filter((d) => String(d.stage || '').toLowerCase() === stage);
      }
      if (contactId) {
        filtered = filtered.filter((d) => d.contactId === contactId);
      }
      return sendJson(res, 200, { data: filtered, count: filtered.length });
    }

    // POST /api/deals
    if (method === 'POST' && pathname === '/api/deals') {
      const body = await readJsonBody(req);
      if (!body.title) {
        return sendJson(res, 400, { error: 'Field "title" is required' });
      }
      const now = new Date().toISOString();
      const deal = {
        id: `dl-${randomUUID().slice(0, 8)}`,
        title: String(body.title),
        value: Number(body.value ?? 0),
        stage: body.stage ? String(body.stage) : 'discovery',
        contactId: body.contactId ? String(body.contactId) : null,
        createdAt: now,
        updatedAt: now,
      };
      deals.push(deal);
      return sendJson(res, 201, deal);
    }

    // /api/deals/:id
    const dealMatch = pathname.match(/^\/api\/deals\/([^/]+)$/);
    if (dealMatch) {
      const id = decodeURIComponent(dealMatch[1]);
      const index = deals.findIndex((d) => d.id === id);

      if (index === -1) {
        return sendJson(res, 404, { error: 'Deal not found', id });
      }

      if (method === 'GET') {
        return sendJson(res, 200, deals[index]);
      }

      if (method === 'PATCH') {
        const body = await readJsonBody(req);
        const current = deals[index];
        const updated = {
          ...current,
          ...(body.title !== undefined ? { title: String(body.title) } : {}),
          ...(body.value !== undefined ? { value: Number(body.value) } : {}),
          ...(body.stage !== undefined ? { stage: String(body.stage) } : {}),
          ...(body.contactId !== undefined
            ? { contactId: body.contactId === null ? null : String(body.contactId) }
            : {}),
          updatedAt: new Date().toISOString(),
        };
        deals[index] = updated;
        return sendJson(res, 200, updated);
      }

      if (method === 'DELETE') {
        deals.splice(index, 1);
        return sendJson(res, 200, { deleted: true, id });
      }
    }

    return sendJson(res, 404, { error: 'Route not found', method, path: pathname });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Internal server error';
    const status = message === 'Invalid JSON body' ? 400 : message === 'Payload too large' ? 413 : 500;
    return sendJson(res, status, { error: message });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`CRM CRUD API listening at http://${HOST}:${PORT}`);
});
