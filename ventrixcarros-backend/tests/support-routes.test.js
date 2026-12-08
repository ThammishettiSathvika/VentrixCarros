
const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const jwt = require("jsonwebtoken");

const secret = "test-only-secret-for-support-route-tests";
process.env.JWT_SECRET = secret;

const app = require("../src/app");
const SupportQuery = require("../src/models/SupportQuery");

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

function validQuery(overrides = {}) {
  return {
    customer_name: "Test Customer",
    phone_number: "9876543210",
    email: "customer@example.com",
    company_name: "Example Company",
    category: "General Enquiry",
    subject: "Unable to update company profile",
    description:
      "The save button returns an error when I update our company profile.",
    priority: "medium",
    ...overrides,
  };
}

async function submitQuery({ headers = {}, body } = {}) {
  return fetch(`${baseUrl}/api/support`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

test("support submission allows unauthenticated public enquiries", async (t) => {
  let savedQuery;

  replace(
    SupportQuery,
    "create",
    async (values) => {
      savedQuery = values;
      return {
        id: 1,
        ...values,
        save: async function () {},
      };
    },
    t
  );

  const response = await submitQuery({ body: validQuery() });
  const data = await response.json();

  assert.equal(response.status, 201);
  assert.equal(data.success, true);
  assert.equal(data.message, "Your customer support query has been submitted successfully.");
  assert.equal(data.ticket_number, `VC-${new Date().getFullYear()}-000001`);
  assert.equal(savedQuery.user_id, null);
});

test("support submission rejects invalid input before database access", async (t) => {
  let queryCreates = 0;

  replace(
    SupportQuery,
    "create",
    async () => {
      queryCreates += 1;
      return {};
    },
    t
  );

  const response = await submitQuery({
    body: validQuery({
      subject: " ",
      description: "short",
      company_name: "x".repeat(151),
      email: "not-an-email",
      priority: "urgent",
    }),
  });
  const data = await response.json();

  assert.equal(response.status, 400);
  assert.equal(data.success, false);
  assert.ok(Array.isArray(data.errors));
  assert.equal(queryCreates, 0);
});

test("authenticated support submission associates the logged-in account", async (t) => {
  let savedQuery;

  replace(
    SupportQuery,
    "create",
    async (values) => {
      savedQuery = values;
      return {
        id: 73,
        ...values,
        save: async function () {},
      };
    },
    t
  );

  const response = await submitQuery({
    headers: authorization(),
    body: validQuery({ user_id: 999 }),
  });
  const data = await response.json();

  assert.equal(response.status, 201);
  assert.equal(data.success, true);
  assert.equal(data.ticket_number, `VC-${new Date().getFullYear()}-000073`);
  assert.equal(savedQuery.user_id, 41);
  assert.equal(savedQuery.email, "customer@example.com");
});

test("support submission reports database errors through the API error handler", async (t) => {
  replace(
    SupportQuery,
    "create",
    async () => {
      throw new Error("database insert failed");
    },
    t
  );

  const originalConsoleError = console.error;
  console.error = () => {};
  t.after(() => {
    console.error = originalConsoleError;
  });

  const response = await submitQuery({ body: validQuery() });
  const data = await response.json();

  assert.equal(response.status, 500);
  assert.equal(data.success, false);
  assert.equal(data.message, "Internal server error");
});
