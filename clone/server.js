const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const PORT = Number(process.env.PORT) || 5173;
const HTML = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');

// --- In-memory data store ---
let nextId = 5;
const contacts = [
  { id: 1, name: 'Ada Lovelace', email: 'ada@analytical.engine', company: 'Analytical Engine Co', status: 'Active', notes: 'First programmer. Owes a demo.', createdAt: '2024-01-15T10:00:00.000Z', updatedAt: '2024-01-15T10:00:00.000Z' },
  { id: 2, name: 'Alan Turing', email: 'alan@bletchley.uk', company: 'Bletchley Park', status: 'Lead', notes: "Intro'd via the cipher group.", createdAt: '2024-01-15T10:00:00.000Z', updatedAt: '2024-01-15T10:00:00.000Z' },
  { id: 3, name: 'Grace Hopper', email: 'grace@navy.mil', company: 'US Navy', status: 'Active', notes: 'Compiler pioneer. Loves a nanosecond.', createdAt: '2024-01-15T10:00:00.000Z', updatedAt: '2024-01-15T10:00:00.000Z' },
  { id: 4, name: 'Katherine Johnson', email: 'kjohnson@nasa.gov', company: 'NASA', status: 'Archived', notes: 'Trajectory legend. Re-engage Q3.', createdAt: '2024-01-15T10:00:00.000Z', updatedAt: '2024-01-15T10:00:00.000Z' },
];

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise(function(resolve, reject) {
    var body = '';
    req.on('data', function(chunk) { body += chunk; });
    req.on('end', function() {
      try { resolve(JSON.parse(body)); }
      catch(e) { reject(e); }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(function(req, res) {
  var urlObj = new URL(req.url, 'http://localhost:' + PORT);
  var pathname = urlObj.pathname;
  var method = req.method;

  // GET /api/contacts
  if (pathname === '/api/contacts' && method === 'GET') {
    var statusFilter = urlObj.searchParams.get('status');
    var q = urlObj.searchParams.get('q');
    var list = contacts.slice();
    if (statusFilter) list = list.filter(function(c) { return c.status === statusFilter; });
    if (q) {
      var lq = q.toLowerCase();
      list = list.filter(function(c) {
        return c.name.toLowerCase().indexOf(lq) !== -1 ||
               c.email.toLowerCase().indexOf(lq) !== -1 ||
               c.company.toLowerCase().indexOf(lq) !== -1;
      });
    }
    return sendJson(res, 200, { contacts: list, total: list.length });
  }

  // GET /api/contacts/:id
  var idMatch = pathname.match(/^\/api\/contacts\/(\d+)$/);
  if (idMatch && method === 'GET') {
    var id = Number(idMatch[1]);
    var contact = contacts.find(function(c) { return c.id === id; });
    if (!contact) { res.writeHead(404); res.end('Not found'); return; }
    return sendJson(res, 200, contact);
  }

  // POST /api/contacts
  if (pathname === '/api/contacts' && method === 'POST') {
    readBody(req).then(function(data) {
      var errors = {};
      if (!data.name || !data.name.trim()) errors.name = 'Name is required';
      if (!data.email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(data.email)) errors.email = 'A valid email is required';
      if (Object.keys(errors).length) {
        return sendJson(res, 422, { errors: errors });
      }
      var now = new Date().toISOString();
      var newContact = { id: nextId++, name: data.name.trim(), email: data.email.trim(), company: data.company || '', status: data.status || 'Lead', notes: data.notes || '', createdAt: now, updatedAt: now };
      contacts.push(newContact);
      sendJson(res, 201, newContact);
    }).catch(function() { res.writeHead(400); res.end('Bad JSON'); });
    return;
  }

  // PUT /api/contacts/:id
  if (idMatch && method === 'PUT') {
    var putId = Number(idMatch[1]);
    readBody(req).then(function(data) {
      var idx = contacts.findIndex(function(c) { return c.id === putId; });
      if (idx === -1) { res.writeHead(404); res.end('Not found'); return; }
      var errors = {};
      if (!data.name || !data.name.trim()) errors.name = 'Name is required';
      if (!data.email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(data.email)) errors.email = 'A valid email is required';
      if (Object.keys(errors).length) {
        return sendJson(res, 422, { errors: errors });
      }
      var orig = contacts[idx];
      contacts[idx] = Object.assign({}, orig, data, { id: orig.id, createdAt: orig.createdAt, updatedAt: new Date().toISOString() });
      sendJson(res, 200, contacts[idx]);
    }).catch(function() { res.writeHead(400); res.end('Bad JSON'); });
    return;
  }

  // DELETE /api/contacts/:id
  if (idMatch && method === 'DELETE') {
    var delId = Number(idMatch[1]);
    var idx = contacts.findIndex(function(c) { return c.id === delId; });
    if (idx !== -1) contacts.splice(idx, 1);
    sendJson(res, 200, { deleted: delId });
    return;
  }

  // SPA — serve HTML for everything else
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end(HTML);
});

server.listen(PORT, function() {
  console.log('Clone server listening on http://localhost:' + PORT);
});
