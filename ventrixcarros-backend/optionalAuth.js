
const jwt = require("jsonwebtoken");

function optionalAuth(req, res, next) {
  const authorization = req.headers.authorization;

  // Allow visitors who do not provide a token.
  if (!authorization) {
    req.user = null;
    return next();
  }

  if (!authorization.startsWith("Bearer ")) {
    return res.status(401).json({
      success: false,
      message: "Invalid authentication header.",
    });
  }

  const token = authorization.slice("Bearer ".length);

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    if (decoded.purpose) {
      return res.status(401).json({
        success: false,
        message: "This token cannot be used for this resource.",
      });
    }

    req.user = {
      id: decoded.sub,
      role: decoded.role,
    };

    return next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: "Invalid or expired authentication token.",
    });
  }
}

module.exports = optionalAuth;
