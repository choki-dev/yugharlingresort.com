/* Booking page: validate the request and send it as a WhatsApp message or an email (via Web3Forms) */
import flatpickr from "flatpickr";

const form = document.getElementById("bookingRequest");

if (form) {
  const error = document.getElementById("bookingError");
  const datesInput = form.querySelector(".js-dates");
  const pretty = (d) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

  const picker = flatpickr(datesInput, {
    mode: "range",
    minDate: "today",
    dateFormat: "j M Y",
    showMonths: window.innerWidth <= 768 ? 1 : 2,
    disableMobile: true,
    locale: { rangeSeparator: "  →  " },
  });

  const params = new URLSearchParams(location.search);

  // ?room=<slug> (from a room page) pre-selects the room
  const slug = params.get("room");
  if (slug) {
    const opt = form.querySelector(`option[data-slug="${CSS.escape(slug)}"]`);
    if (opt) opt.selected = true;
  }

  // ?checkin=&checkout=&adults=&children=&rooms= (Mail Now on the availability page) pre-fill the stay
  const fromISO = (s) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || "");
    return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
  };
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const checkinParam = fromISO(params.get("checkin"));
  const checkoutParam = fromISO(params.get("checkout"));
  if (checkinParam && checkoutParam && checkinParam >= today && checkoutParam > checkinParam) {
    picker.setDate([checkinParam, checkoutParam], true);
  }
  const preselect = (name, val) => {
    const opt = Array.from(form.elements[name].options).find((o) => o.value === val);
    if (opt) opt.selected = true;
  };
  preselect("adults", params.get("adults"));
  preselect("kids", params.get("children"));
  preselect("rooms", params.get("rooms"));

  const field = (name) => form.elements[name];
  const value = (name) => (field(name).value || "").trim();

  function fail(message, name) {
    error.textContent = message;
    const el = name === "dates" ? datesInput : field(name);
    el.closest(".form-field").classList.add("is-invalid");
    if (name === "dates") picker.open();
    else el.focus();
  }

  const openMailApp = (subject, text) => {
    window.location.href = `mailto:${form.dataset.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`;
  };

  // hCaptcha's script is heavy, so load it only when the form scrolls near the screen or is used
  let captchaLoaded = false;
  const loadCaptcha = () => {
    if (captchaLoaded) return;
    captchaLoaded = true;
    const s = document.createElement("script");
    s.src = "https://js.hcaptcha.com/1/api.js";
    s.async = true;
    document.head.appendChild(s);
  };
  const captchaBox = form.querySelector(".booking-captcha");
  if (captchaBox && "IntersectionObserver" in window) {
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        io.disconnect();
        loadCaptcha();
      }
    }, { rootMargin: "600px 0px" });
    io.observe(captchaBox);
  } else {
    loadCaptcha();
  }
  form.addEventListener("focusin", loadCaptcha, { once: true });

  // hCaptcha writes its token into this field once the guest ticks the box
  const captchaToken = () => (form.querySelector('[name="h-captcha-response"]')?.value || "").trim();
  const resetCaptcha = () => {
    try {
      window.hcaptcha?.reset();
    } catch {}
  };

  async function sendEmail(subject, text, button) {
    const captcha = captchaToken();
    if (!captcha) {
      error.textContent = "Please tick the “I am human” box before sending by email.";
      form.querySelector(".booking-captcha")?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    const label = button.innerHTML;
    button.disabled = true;
    button.textContent = "Sending…";
    try {
      // Hidden "website" field: people leave it empty, form-filling bots don't. Pretend it worked.
      if (!value("website")) {
        const res = await fetch("https://api.web3forms.com/submit", {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({
            access_key: form.dataset.key,
            subject,
            from_name: "Yugharling Website",
            name: value("name"),
            phone: value("phone"),
            // Web3Forms uses "email" as the reply-to, so replying answers the guest directly
            ...(value("email") ? { email: value("email") } : {}),
            message: text,
            "h-captcha-response": captcha,
          }),
        });
        const result = await res.json().catch(() => ({}));
        if (!res.ok || !result.success) {
          const err = new Error(result.message || `HTTP ${res.status}`);
          err.captcha = /captcha/i.test(result.message || "");
          throw err;
        }
      }
      error.classList.add("is-success");
      error.textContent = "Thank you! Your request has been sent. Our reservations team will contact you shortly.";
      form.reset();
      picker.clear();
    } catch (err) {
      if (err?.captcha) {
        // Expired or rejected check: let the guest tick the box again
        error.textContent = "The “I am human” check expired. Please tick it again and resend.";
      } else {
        // Sending failed (offline, blocked, key problem): fall back to the mail app
        openMailApp(subject, text);
      }
    } finally {
      resetCaptcha();
      button.disabled = false;
      button.innerHTML = label;
    }
  }

  form.addEventListener("input", (e) => e.target.closest(".form-field")?.classList.remove("is-invalid"));
  picker.config.onChange.push(() => datesInput.closest(".form-field").classList.remove("is-invalid"));

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    error.textContent = "";
    error.classList.remove("is-success");
    form.querySelectorAll(".is-invalid").forEach((el) => el.classList.remove("is-invalid"));

    if (!value("name")) return fail("Please enter your full name.", "name");
    if (!value("phone")) return fail("Please enter a phone or WhatsApp number.", "phone");
    if (value("email") && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value("email"))) return fail("Please enter a valid email address.", "email");
    const [checkin, checkout] = picker.selectedDates;
    if (!checkin || !checkout) return fail("Please choose your check-in and check-out dates.", "dates");

    const nights = Math.max(1, Math.round((checkout - checkin) / 86400000));
    const lines = [
      "Hello Yugharling Resort,",
      "",
      "I would like to make a booking request:",
      "",
      "Personal information",
      `• Name: ${value("name")}`,
      `• Phone: ${value("phone")}`,
      value("email") ? `• Email: ${value("email")}` : null,
      value("country") ? `• Country: ${value("country")}` : null,
      "",
      "Travel requirements",
      `• Check-in: ${pretty(checkin)}`,
      `• Check-out: ${pretty(checkout)} (${nights} ${nights === 1 ? "night" : "nights"})`,
      `• Room type: ${value("room") || "No preference"}`,
      `• Bed type: ${value("bed") || "No preference"}`,
      `• Adults: ${value("adults")}`,
      `• Kids: ${value("kids")}`,
      `• Rooms: ${value("rooms")}`,
      value("notes") ? "" : null,
      value("notes") ? `Special requests: ${value("notes")}` : null,
      "",
      "Please let me know if this is available. Thank you!",
    ].filter((l) => l !== null);

    // Send via Email posts to Web3Forms; if that fails, it opens the guest's mail app instead
    if (e.submitter?.value === "email") {
      const subject = `Booking request: ${value("name")}, ${pretty(checkin)} – ${pretty(checkout)}`;
      sendEmail(subject, lines.join("\n"), e.submitter);
      return;
    }

    const number = (form.dataset.whatsapp || "").replace(/\D/g, "");
    const url = `https://wa.me/${number}?text=${encodeURIComponent(lines.join("\n"))}`;
    // (a "noopener" window.open always returns null, so detach the opener by hand)
    const win = window.open(url, "_blank");
    if (win) win.opener = null;
    else window.location.href = url; // popup blocked: open in this tab
  });
}
