const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const jwt = require("jsonwebtoken");

const secret = "test-only-secret-for-support-route-tests";
process.env.JWT_SECRET = secret;

const app = require("../src/app");
const SupportTicket = require("../src/models/SupportTicket");
const User = require("../src/models/User");

let server;
let baseUrl;

test.before(async () => {
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  if (server) {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
});

function replace(target, key, value, t) {
  const original = target[key];
  target[key] = value;
  t.after(() => {
    target[key] = original;
  });
}

function authorization(userId = 41) {
  const token = jwt.sign({ sub: userId, role: "recruiter" }, secret);
  return { Authorization: `Bearer ${token}` };
}

function validTicket(overrides = {}) {
  return {
    subject: "Unable to update company profile",
    description: "The save button returns an error when I update our company profile.",
    company_name: "Example Company",
    contact_email: "customer@example.com",
    priority: "medium",
    ...overrides,
  };
}

async function submitTicket({ headers = {}, body } = {}) {
  return fetch(`${baseUrl}/api/support`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

test("support submission rejects unauthenticated requests", async () => {
  const response = await submitTicket({ body: validTicket() });
  const data = await response.json();

  assert.equal(response.status, 401);
  assert.equal(data.success, false);
});

test("support submission rejects invalid input before database access", async (t) => {
  let userLookups = 0;
  let ticketCreates = 0;

  replace(User, "findByPk", async () => {
    userLookups += 1;
    return { id: 41, email: "customer@example.com" };
  }, t);
  replace(SupportTicket, "create", async () => {
    ticketCreates += 1;
    return { id: 1 };
  }, t);

  const response = await submitTicket({
    headers: authorization(),
    body: validTicket({
      subject: " ",
      description: "short",
      company_name: "x".repeat(151),
      contact_email: "not-an-email",
      priority: "urgent",
    }),
  });
  const data = await response.json();

  assert.equal(response.status, 400);
  assert.equal(data.success, false);
  assert.ok(Array.isArray(data.errors));
  assert.equal(userLookups, 0);
  assert.equal(ticketCreates, 0);
});

test("authenticated support submission stores the verified account email and returns its ticket ID", async (t) => {
  let savedTicket;
  replace(User, "findByPk", async (id, options) => {
    assert.equal(id, 41);
    assert.deepEqual(options, { attributes: ["id", "email"] });
    return { id: 41, email: "verified@example.com" };
  }, t);
  replace(SupportTicket, "create", async (values) => {
    savedTicket = values;
    return { id: 73, ...values };
  }, t);

  const response = await submitTicket({
    headers: authorization(),
    body: validTicket({
      contact_email: "forged@example.com",
      user_id: 999,
    }),
  });
  const data = await response.json();

  assert.equal(response.status, 201);
  assert.equal(data.success, true);
  assert.equal(data.message, "Support ticket created.");
  assert.equal(data.ticket.id, 73);
  assert.equal(savedTicket.contact_email, "verified@example.com");
  assert.equal(Object.hasOwn(savedTicket, "user_id"), false);
});

test("support submission reports database errors through the API error handler", async (t) => {
  replace(User, "findByPk", async () => ({
    id: 41,
    email: "verified@example.com",
  }), t);
  replace(SupportTicket, "create", async () => {
    throw new Error("database insert failed");
  }, t);

  const originalConsoleError = console.error;
  console.error = () => {};
  t.after(() => {
    console.error = originalConsoleError;
  });

  const response = await submitTicket({
    headers: authorization(),
    body: validTicket(),
  });
  const data = await response.json();

  assert.equal(response.status, 500);
  assert.equal(data.success, false);
  assert.equal(data.message, "Internal server error");
});
