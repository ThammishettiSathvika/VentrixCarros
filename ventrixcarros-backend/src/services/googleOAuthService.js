const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const { OAuth2Client } = require("google-auth-library");

function getOAuthConfig() {
  const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_CALLBACK_URL, JWT_SECRET } =
    process.env;

  if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET || !GOOGLE_CALLBACK_URL || !JWT_SECRET) {
    const error = new Error(
      "Google sign-in is not configured. Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_CALLBACK_URL, and JWT_SECRET."
    );
    error.status = 503;
    throw error;
  }

  return {
    clientId: GOOGLE_CLIENT_ID,
    clientSecret: GOOGLE_CLIENT_SECRET,
    callbackUrl: GOOGLE_CALLBACK_URL,
  };
}

function createAuthorizationRequest(intent, companyName) {
  const config = getOAuthConfig();
  const state = jwt.sign(
    {
      nonce: crypto.randomBytes(32).toString("base64url"),
      intent,
      companyName: companyName || "",
    },
    process.env.JWT_SECRET,
    { expiresIn: "10m" }
  );
  const client = new OAuth2Client(
    config.clientId,
    config.clientSecret,
    config.callbackUrl
  );

  return {
    state,
    url: client.generateAuthUrl({
      access_type: "online",
      prompt: "select_account",
      scope: ["openid", "email", "profile"],
      state,
    }),
  };
}

function validateState(state, cookieState) {
  if (
    typeof state !== "string" ||
    typeof cookieState !== "string" ||
    state.length !== cookieState.length ||
    !crypto.timingSafeEqual(Buffer.from(state), Buffer.from(cookieState))
  ) {
    const error = new Error("Google sign-in state is invalid or expired.");
    error.status = 400;
    throw error;
  }

  try {
    const context = jwt.verify(state, process.env.JWT_SECRET);
    if (!context.nonce || !["signup", "login"].includes(context.intent)) {
      throw new Error("Invalid OAuth state.");
    }
    return context;
  } catch (cause) {
    const error = new Error("Google sign-in state is invalid or expired.");
    error.status = 400;
    error.cause = cause;
    throw error;
  }
}

async function verifyGoogleCode(code) {
  const config = getOAuthConfig();
  const client = new OAuth2Client(
    config.clientId,
    config.clientSecret,
    config.callbackUrl
  );
  const { tokens } = await client.getToken(code);

  if (!tokens.id_token) {
    const error = new Error("Google did not return a verified identity token.");
    error.status = 401;
    throw error;
  }

  const ticket = await client.verifyIdToken({
    idToken: tokens.id_token,
    audience: config.clientId,
  });
  const profile = ticket.getPayload();

  if (
    !profile ||
    profile.email_verified !== true ||
    !profile.email ||
    !profile.name
  ) {
    const error = new Error(
      "Google must provide a verified email address and account name."
    );
    error.status = 401;
    throw error;
  }

  return {
    email: profile.email,
    name: profile.name,
  };
}

module.exports = {
  createAuthorizationRequest,
  validateState,
  verifyGoogleCode,
};
