const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");

const secret = "test-only-google-auth-secret";
process.env.JWT_SECRET = secret;
process.env.GOOGLE_CLIENT_ID = "test-client-id";
process.env.GOOGLE_CLIENT_SECRET = "test-client-secret";
process.env.GOOGLE_CALLBACK_URL =
  "http://localhost:5000/api/auth/google/callback";

const sequelize = require("../src/config/database");
const User = require("../src/models/User");
const Company = require("../src/models/Company");
const SignupOtp = require("../src/models/SignupOtp");
const authService = require("../src/services/authService");
const googleOAuthService = require("../src/services/googleOAuthService");
const authController = require("../src/controllers/authController");

function replace(target, key, value, t) {
  const original = target[key];
  target[key] = value;
  t.after(() => {
    target[key] = original;
  });
}

test("Google authorization requests use signed state and required OAuth scopes", () => {
  const authorization = googleOAuthService.createAuthorizationRequest(
    "signup",
    "Example Company"
  );
  const url = new URL(authorization.url);

  assert.equal(url.origin, "https://accounts.google.com");
  assert.deepEqual(
    url.searchParams.get("scope").split(" ").sort(),
    ["email", "openid", "profile"].sort()
  );
  assert.equal(url.searchParams.get("state"), authorization.state);

  const context = googleOAuthService.validateState(
    authorization.state,
    authorization.state
  );
  assert.equal(context.intent, "signup");
  assert.equal(context.companyName, "Example Company");
  assert.throws(
    () => googleOAuthService.validateState(authorization.state, "tampered"),
    /state is invalid or expired/
  );
});

test("OAuth redirects resolve to the configured frontend page directory", () => {
  const originalFrontendUrl = process.env.FRONTEND_URL;
  const originalFrontendPagePath = process.env.FRONTEND_PAGE_PATH;
  process.env.FRONTEND_URL = "http://127.0.0.1:5500";
  process.env.FRONTEND_PAGE_PATH = "company app/company app";

  try {
    const redirectUrl = new URL(
      authController.getFrontendPage("signup.html", { google_error: "not configured" })
    );
    assert.equal(
      redirectUrl.href,
      "http://127.0.0.1:5500/company%20app/company%20app/signup.html#google_error=not+configured"
    );
    assert.equal(
      authController.getFrontendPage("login.html", {}),
      "http://127.0.0.1:5500/company%20app/company%20app/login.html"
    );
  } finally {
    if (originalFrontendUrl === undefined) {
      delete process.env.FRONTEND_URL;
    } else {
      process.env.FRONTEND_URL = originalFrontendUrl;
    }

    if (originalFrontendPagePath === undefined) {
      delete process.env.FRONTEND_PAGE_PATH;
    } else {
      process.env.FRONTEND_PAGE_PATH = originalFrontendPagePath;
    }
  }
});

test("new Google signup creates a recruiter and company and issues the normal JWT", async (t) => {
  replace(sequelize, "transaction", async (callback) =>
    callback({ LOCK: { UPDATE: "UPDATE" } }), t);
  replace(User, "findOne", async () => null, t);
  replace(Company, "findOne", async () => null, t);
  replace(Company, "create", async (values) => ({
    id: 26,
    ...values,
  }), t);

  let createdUser;
  replace(User, "create", async (values) => {
    createdUser = values;
    return {
      id: 64,
      name: values.name,
      email: values.email,
      role: values.role,
      company_id: values.company_id,
    };
  }, t);

  const result = await authService.loginWithGoogle({
    email: "New.User@example.com",
    name: "New User",
    companyName: "Example Company",
    intent: "signup",
  });

  assert.equal(result.isNewUser, true);
  assert.equal(createdUser.email, "new.user@example.com");
  assert.equal(createdUser.name, "New User");
  assert.equal(createdUser.role, "recruiter");
  assert.equal(createdUser.company_id, 26);
  assert.notEqual(createdUser.password_hash, undefined);
  assert.notEqual(createdUser.password_hash, "");
  const token = jwt.verify(result.token, secret);
  assert.equal(token.sub, 64);
  assert.equal(token.role, "recruiter");
  assert.equal(result.user.company_id, 26);
});

test("existing Google email logs in without creating another account", async (t) => {
  replace(sequelize, "transaction", async (callback) =>
    callback({ LOCK: { UPDATE: "UPDATE" } }), t);
  replace(User, "findOne", async () => ({
    id: 9,
    name: "Existing Account",
    email: "person@example.com",
    role: "recruiter",
    company_id: 17,
  }), t);

  replace(SignupOtp, "findOne", async () => null, t);
  let otpUpdate;
  replace(SignupOtp, "update", async (values, options) => {
    otpUpdate = { values, options };
  }, t);
  replace(Company, "create", async () => {
    throw new Error("Existing users must not create another company.");
  }, t);
  replace(User, "create", async () => {
    throw new Error("Existing users must not create another account.");
  }, t);

  const result = await authService.loginWithGoogle({
    email: "PERSON@example.com",
    name: "Google Profile Name",
    intent: "login",
  });

  assert.equal(result.isNewUser, false);
  assert.equal(result.user.id, 9);
  assert.equal(otpUpdate.values.verified_at instanceof Date, true);
  const token = jwt.verify(result.token, secret);
  assert.equal(token.sub, 9);
  assert.equal(token.role, "recruiter");
});

test("Google signup requires a company name for a new account", async (t) => {
  replace(sequelize, "transaction", async (callback) =>
    callback({ LOCK: { UPDATE: "UPDATE" } }), t);
  replace(User, "findOne", async () => null, t);
  replace(Company, "findOne", async () => null, t);
  let companyCreateCalled = false;
  replace(Company, "create", async () => {
    companyCreateCalled = true;
  }, t);

  await assert.rejects(
    authService.loginWithGoogle({
      email: "new@example.com",
      name: "New User",
      intent: "signup",
    }),
    (error) => error.status === 400 && /company name/.test(error.message)
  );
  assert.equal(companyCreateCalled, false);
});
