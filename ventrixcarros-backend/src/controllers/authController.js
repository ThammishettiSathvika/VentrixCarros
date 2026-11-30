const authService = require("../services/authService");
const accountExportService = require("../services/accountExportService");
const googleOAuthService = require("../services/googleOAuthService");

function getFrontendPage(page, fragmentParams) {
  const frontendUrl = process.env.FRONTEND_URL;
  if (!frontendUrl) {
    const error = new Error("FRONTEND_URL is missing from the backend environment.");
    error.status = 503;
    throw error;
  }

  const frontendOrigin = new URL(frontendUrl).origin;
  const pagePath = (process.env.FRONTEND_PAGE_PATH || "")
    .split("/")
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  const baseUrl = new URL(pagePath ? `${pagePath}/` : "/", `${frontendOrigin}/`);
  const destination = new URL(page, baseUrl);
  destination.hash = new URLSearchParams(fragmentParams).toString();
  return destination.toString();
}

function redirectGoogleError(res, page, message) {
  try {
    res.redirect(getFrontendPage(page, { google_error: message }));
  } catch (error) {
    res.status(error.status || 500).json({
      success: false,
      message: error.message,
    });
  }
}

function readCookie(req, name) {
  const cookieHeader = req.headers.cookie || "";
  const cookie = cookieHeader
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`));

  return cookie ? decodeURIComponent(cookie.slice(name.length + 1)) : "";
}

function setOAuthStateCookie(res, req, state) {
  const secure = req.secure || req.headers["x-forwarded-proto"] === "https";
  res.setHeader(
    "Set-Cookie",
    `ventrix_google_oauth_state=${encodeURIComponent(state)}; Path=/api/auth/google/callback; HttpOnly; SameSite=Lax; Max-Age=600${secure ? "; Secure" : ""}`
  );
}

function clearOAuthStateCookie(res, req) {
  const secure = req.secure || req.headers["x-forwarded-proto"] === "https";
  res.setHeader(
    "Set-Cookie",
    `ventrix_google_oauth_state=; Path=/api/auth/google/callback; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`
  );
}

function beginGoogleAuth(req, res) {
  const intent = req.query.intent === "signup" ? "signup" : "login";
  const page = intent === "signup" ? "signup.html" : "login.html";
  const companyName =
    typeof req.query.companyName === "string"
      ? req.query.companyName.trim().slice(0, 150)
      : "";

  try {
    const authorization = googleOAuthService.createAuthorizationRequest(
      intent,
      companyName
    );
    setOAuthStateCookie(res, req, authorization.state);
    res.redirect(authorization.url);
  } catch (error) {
    redirectGoogleError(res, page, error.message);
  }
}

async function completeGoogleAuth(req, res) {
  clearOAuthStateCookie(res, req);
  let page = "signup.html";

  try {
    const state = String(req.query.state || "");
    const stateCookie = readCookie(req, "ventrix_google_oauth_state");
    const context = googleOAuthService.validateState(state, stateCookie);
    page = context.intent === "signup" ? "signup.html" : "login.html";

    if (req.query.error) {
      throw new Error("Google sign-in was cancelled or denied.");
    }

    const code = String(req.query.code || "");
    if (!code) {
      const error = new Error("Google did not return an authorization code.");
      error.status = 401;
      throw error;
    }

    const profile = await googleOAuthService.verifyGoogleCode(code);
    const result = await authService.loginWithGoogle({
      ...profile,
      intent: context.intent,
      companyName: context.companyName,
    });

    const destination = result.isNewUser
      ? "company-profile.html"
      : result.user.role === "admin"
        ? "admin-dashboard.html"
        : result.user.role === "telecaller"
          ? "telecaller-support.html"
          : "dashboard.html";

    res.redirect(
      getFrontendPage(page, {
        google_token: result.token,
        google_user: JSON.stringify(result.user),
        google_next: destination,
      })
    );
  } catch (error) {
    redirectGoogleError(
      res,
      page,
      error.message || "Google sign-in could not be completed."
    );
  }
}

async function register(req, res, next) {
  try {
    const result = await authService.register(req.body);

    res.status(201).json({
      success: true,
      message: result.message,
      otpRequired: result.otpRequired,
      user: result.user,
    });
  } catch (error) {
    next(error);
  }
}

async function resendSignupOtp(req, res, next) {
  try {
    const result = await authService.resendSignupOtp(req.body);
    res.json({ success: true, ...result });
  } catch (error) {
    next(error);
  }
}

async function login(req, res, next) {
  try {
    const result = await authService.login(req.body);
    res.json({
      success: true,
      message: "Login successful.",
      ...result,
    });
  } catch (error) {
    next(error);
  }
}

async function verifyOtp(req, res) {
  try {
    const result = await authService.verifyLoginOtp(req.body);

    res.json({
      success: true,
      message: result.paymentToken
        ? "Email verified. Continue to payment."
        : "Login successful.",
      ...result,
    });
  } catch (error) {
    const status = Number.isInteger(error.status) ? error.status : 500;

    res.status(status).json({
      success: false,
      message:
        status < 500
          ? error.message
          : "Could not verify the code. Please try again.",
    });
  }
}

async function currentUser(req, res, next) {
  try {
    const user = await authService.getCurrentUser(req.user.id);

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User account was not found.",
      });
    }

    res.json({ success: true, user });
  } catch (error) {
    next(error);
  }
}

async function exportAccountData(req, res, next) {
  try {
    const data = await accountExportService.exportAccountData(req.user.id);

    res.json({
      success: true,
      data,
    });
  } catch (error) {
    next(error);
  }
}

module.exports = {
  register,
  getFrontendPage,
  beginGoogleAuth,
  completeGoogleAuth,
  resendSignupOtp,
  login,
  verifyOtp,
  currentUser,
  exportAccountData,
};