(function () {
  let checking = false;

  function redirectToLogin() {
    localStorage.removeItem("ventrixcarrosToken");
    localStorage.removeItem("ventrixcarrosUser");
    window.location.replace("login.html");
  }

  function redirectToSubscription() {
    document.documentElement.style.visibility = "hidden";
    window.location.replace("subscription-expired.html");
  }

  async function checkSubscription() {
    if (checking) return;
    checking = true;

    try {
      const token = localStorage.getItem("ventrixcarrosToken");

      if (!token) {
        redirectToLogin();
        return;
      }

      const response = await fetch(
        `${window.APP_CONFIG.API_BASE_URL}/subscriptions/current`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${token}`,
          },
          cache: "no-store",
        }
      );

      if (response.status === 401) {
        redirectToLogin();
        return;
      }

      if (!response.ok) {
        throw new Error("Unable to verify subscription.");
      }

      const data = await response.json();
      const subscription = data.subscription;
      const now = Date.now();

      const isActive =
        subscription &&
        subscription.status === "active" &&
        new Date(subscription.starts_at).getTime() <= now &&
        new Date(subscription.ends_at).getTime() > now;

      if (!isActive) {
        redirectToSubscription();
        return;
      }

      document.documentElement.style.visibility = "visible";

    } catch (error) {
      console.error("Subscription verification failed:", error);
      redirectToSubscription();
    } finally {
      checking = false;
    }
  }

  checkSubscription();

  setInterval(checkSubscription, 30000);

  document.addEventListener("visibilitychange", function () {
    if (!document.hidden) {
      checkSubscription();
    }
  });

  window.addEventListener("pageshow", checkSubscription);
  window.addEventListener("focus", checkSubscription);
})();